// 편집기의 변경 번호(changeSeq)를 지켜보다가 잠시 멈추면 서버에 저장하는 자동 저장 제어기
export type SaveState = 'saved' | 'dirty' | 'saving' | 'conflict' | 'failed' | 'confirm';

export type PutResult =
  | { ok: true; etag: string }
  | { ok: false; status: number; code: string; message: string };

// 편집기가 저장 바이트를 만들 때 빠지는 내용(손실 보고 한 건)
export interface ContentLoss { code: string; subject: string; path: string; reason: string }

const LOSS_TEXT: Record<string, string> = {
  binaryContentEmptied: '그림 등 첨부 데이터가 비어서 저장됨',
  controlOmitted: '개체가 빠짐',
  metadataReduced: '필드 설정 일부가 빠짐',
};

// 손실 보고를 사용자에게 보일 한 문장으로. 빠지는 것이 없으면 undefined
export function lossMessage(losses: ContentLoss[]): string | undefined {
  if (!losses.length) return undefined;
  const byCode = new Map<string, number>();
  for (const l of losses) byCode.set(l.code, (byCode.get(l.code) ?? 0) + 1);
  const parts = [...byCode].map(([code, n]) => `${LOSS_TEXT[code] ?? code} ${n}건`);
  return `저장하면 문서 내용 일부가 빠집니다 (${parts.join(', ')}). 확인하기 전에는 저장하지 않습니다.`;
}

export interface AutoSaveDeps {
  readSeq(): Promise<number>;
  // loss가 있으면 저장 전에 사용자 확인을 받는다 (편집기의 내보내기 손실 보고)
  exportBytes(): Promise<{ bytes: Uint8Array; loss?: string }>;
  put(bytes: Uint8Array, etag: string, opts: { confirm?: boolean; force?: boolean }): Promise<PutResult>;
  markSaved(): Promise<void>;
  onState(state: SaveState, message: string): void;
  now(): number;
}

export interface AutoSaveOptions {
  delayMs: number;   // 마지막 변경 후 이만큼 조용하면 저장
  retryMs: number;   // 저장 실패 후 다시 시도할 때까지
  blocked?: string;  // 값이 있으면 사용자가 확인할 때까지 저장하지 않는다 (잘린 파일 의심 등)
}

export class AutoSaver {
  private deps: AutoSaveDeps;
  private opts: AutoSaveOptions;
  private etag: string;
  private seenSeq: number;
  private savedSeq: number;
  private lastChangeAt = 0;
  private failedAt = 0;
  private saving: Promise<boolean> | null = null;
  private acceptedLoss: string | undefined; // 사용자가 확인한 손실. 같은 손실이면 다시 묻지 않는다
  state: SaveState = 'saved';

  constructor(deps: AutoSaveDeps, etag: string, initialSeq: number, opts: AutoSaveOptions) {
    this.deps = deps;
    this.opts = opts;
    this.etag = etag;
    this.seenSeq = initialSeq;
    this.savedSeq = initialSeq;
    if (opts.blocked) this.set('confirm', opts.blocked);
  }

  get hasUnsaved() {
    return this.seenSeq !== this.savedSeq;
  }

  private set(state: SaveState, message = '') {
    this.state = state;
    this.deps.onState(state, message);
  }

  // 주기적으로(또는 변경 이벤트가 오면) 부른다
  async tick() {
    const seq = await this.deps.readSeq();
    const now = this.deps.now();
    if (seq !== this.seenSeq) {
      this.seenSeq = seq;
      this.lastChangeAt = now;
      if (this.state === 'saved') this.set('dirty');
    }
    if (this.saving || !this.hasUnsaved) return;
    if (this.state === 'dirty' && now - this.lastChangeAt >= this.opts.delayMs) await this.save();
    else if (this.state === 'failed' && now - this.failedAt >= this.opts.retryMs) await this.save();
  }

  // 다른 문서로 넘어가기 전 등, 지금 바로 저장한다. 저장할 것이 없거나 성공하면 true
  async flush(): Promise<boolean> {
    await this.tick();
    if (this.saving) await this.saving;
    if (!this.hasUnsaved) return true;
    if (this.state === 'conflict' || this.state === 'confirm') return false;
    return this.save();
  }

  // 잘린 파일 의심이나 쪽 수 급감을 사용자가 확인했을 때
  confirm() {
    this.opts.blocked = undefined;
    return this.save({ confirm: true });
  }

  // 충돌 시 "내 내용으로 덮어쓰기" (서버가 디스크 쪽 내용을 백업한 뒤 덮어쓴다)
  overwrite() {
    return this.save({ force: true });
  }

  private save(flags: { confirm?: boolean; force?: boolean } = {}): Promise<boolean> {
    if (this.saving) return this.saving;
    if (this.opts.blocked && !flags.confirm) return Promise.resolve(false);
    this.saving = this.doSave(flags).finally(() => { this.saving = null; });
    return this.saving;
  }

  private async doSave(flags: { confirm?: boolean; force?: boolean }): Promise<boolean> {
    const seq = this.seenSeq;
    this.set('saving');
    let result: PutResult;
    try {
      const out = await this.deps.exportBytes();
      if (out.loss && out.loss !== this.acceptedLoss) {
        if (!flags.confirm) {
          this.set('confirm', out.loss);
          return false;
        }
        this.acceptedLoss = out.loss;
      }
      result = await this.deps.put(out.bytes, this.etag, flags);
    } catch (e) {
      result = { ok: false, status: 0, code: 'NETWORK', message: `서버에 연결할 수 없습니다. (${(e as Error).message})` };
    }
    if (result.ok) {
      this.etag = result.etag;
      this.savedSeq = seq;
      await this.deps.markSaved();
      this.set(this.hasUnsaved ? 'dirty' : 'saved');
      return true;
    }
    if (result.status === 409) this.set('conflict', '다른 곳에서 파일이 바뀌었습니다. 다시 불러오거나 내 내용으로 덮어쓰세요.');
    else if (result.code === 'PAGE_DROP' || result.code === 'OBJECT_DROP') this.set('confirm', result.message);
    else {
      this.failedAt = this.deps.now();
      this.set('failed', result.message);
    }
    return false;
  }
}
