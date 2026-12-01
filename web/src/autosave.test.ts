// 자동 저장 제어기의 상태 전이(변경 감지, 지연 저장, 충돌, 실패 재시도, 확인 필요)를 확인한다
import { describe, expect, it } from 'vitest';
import { AutoSaver, lossMessage, type PutResult, type SaveState } from './autosave.ts';

function setup(opts: { blocked?: string; put?: (n: number) => PutResult | Promise<PutResult>; loss?: () => string | undefined } = {}) {
  const log: SaveState[] = [];
  const puts: { etag: string; confirm?: boolean; force?: boolean }[] = [];
  let seq = 0;
  let clock = 0;
  let marked = 0;
  const saver = new AutoSaver({
    readSeq: async () => seq,
    exportBytes: async () => ({ bytes: new Uint8Array([seq]), loss: opts.loss?.() }),
    put: async (_b, etag, flags) => {
      puts.push({ etag, ...flags });
      return opts.put ? opts.put(puts.length) : { ok: true, etag: `"e${puts.length}"` };
    },
    markSaved: async () => { marked++; },
    onState: (s) => log.push(s),
    now: () => clock,
  }, '"e0"', 0, { delayMs: 2000, retryMs: 5000, blocked: opts.blocked });
  return {
    saver, log, puts,
    edit: () => { seq++; },
    wait: (ms: number) => { clock += ms; },
    marked: () => marked,
  };
}

describe('자동 저장', () => {
  it('변경이 없으면 저장하지 않는다', async () => {
    const t = setup();
    t.wait(10_000);
    await t.saver.tick();
    expect(t.puts).toHaveLength(0);
    expect(t.saver.state).toBe('saved');
  });

  it('변경 → 2초 조용 → 저장 → 저장됨', async () => {
    const t = setup();
    t.edit();
    await t.saver.tick();
    expect(t.saver.state).toBe('dirty');
    t.wait(1999);
    await t.saver.tick();
    expect(t.puts).toHaveLength(0);
    t.wait(1);
    await t.saver.tick();
    expect(t.puts).toEqual([{ etag: '"e0"' }]);
    expect(t.log).toEqual(['dirty', 'saving', 'saved']);
    expect(t.marked()).toBe(1);
  });

  it('계속 입력하는 동안에는 저장을 미룬다', async () => {
    const t = setup();
    for (let i = 0; i < 5; i++) {
      t.edit();
      await t.saver.tick();
      t.wait(1000);
    }
    expect(t.puts).toHaveLength(0);
  });

  it('다음 저장에는 새 ETag를 쓴다', async () => {
    const t = setup();
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    expect(t.puts.map((p) => p.etag)).toEqual(['"e0"', '"e1"']);
  });

  it('저장 중에 들어온 변경은 놓치지 않고 다시 dirty가 된다', async () => {
    let release: () => void = () => {};
    const t = setup({ put: (n) => new Promise((r) => { release = () => r({ ok: true, etag: `"e${n}"` }); }) });
    t.edit(); await t.saver.tick(); t.wait(2000);
    const saving = t.saver.tick();
    await Promise.resolve();
    t.edit();
    await t.saver.tick();
    release();
    await saving;
    expect(t.saver.state).toBe('dirty');
    expect(t.saver.hasUnsaved).toBe(true);
  });

  it('409면 충돌 상태가 되고, 덮어쓰기는 force로 저장한다', async () => {
    const t = setup({ put: (n) => (n === 1 ? { ok: false, status: 409, code: 'CONFLICT', message: '' } : { ok: true, etag: '"e2"' }) });
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    expect(t.saver.state).toBe('conflict');
    t.wait(60_000); await t.saver.tick();
    expect(t.puts).toHaveLength(1);
    await t.saver.overwrite();
    expect(t.puts[1].force).toBe(true);
    expect(t.saver.state).toBe('saved');
  });

  it('네트워크 오류면 실패 상태가 되고 5초 뒤 다시 시도한다', async () => {
    const t = setup({ put: (n) => { if (n === 1) throw new Error('offline'); return { ok: true, etag: '"e2"' }; } });
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    expect(t.saver.state).toBe('failed');
    t.wait(4999); await t.saver.tick();
    expect(t.puts).toHaveLength(1);
    t.wait(1); await t.saver.tick();
    expect(t.saver.state).toBe('saved');
  });

  it('쪽 수 급감(PAGE_DROP)은 확인 필요 상태가 되고, 확인하면 confirm으로 저장한다', async () => {
    const t = setup({ put: (n) => (n === 1 ? { ok: false, status: 422, code: 'PAGE_DROP', message: '쪽 수 급감' } : { ok: true, etag: '"e2"' }) });
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    expect(t.saver.state).toBe('confirm');
    t.wait(60_000); await t.saver.tick();
    expect(t.puts).toHaveLength(1);
    await t.saver.confirm();
    expect(t.puts[1].confirm).toBe(true);
  });

  it('개체 손실(OBJECT_DROP)도 확인 필요 상태가 된다', async () => {
    const t = setup({ put: () => ({ ok: false, status: 422, code: 'OBJECT_DROP', message: '개체 3개' }) });
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    expect(t.saver.state).toBe('confirm');
  });

  it('잘린 파일 의심으로 막힌 문서는 확인 전까지 저장하지 않는다', async () => {
    const t = setup({ blocked: '잘린 파일 의심' });
    expect(t.saver.state).toBe('confirm');
    t.edit(); await t.saver.tick(); t.wait(60_000); await t.saver.tick();
    expect(t.puts).toHaveLength(0);
    expect(await t.saver.flush()).toBe(false);
    await t.saver.confirm();
    expect(t.puts).toHaveLength(1);
  });

  it('내보내기 손실 보고가 있으면 올리지 않고 확인을 기다린다', async () => {
    const t = setup({ loss: () => '그림 1건' });
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    expect(t.saver.state).toBe('confirm');
    expect(t.puts).toHaveLength(0);
    expect(await t.saver.flush()).toBe(false);
    await t.saver.confirm();
    expect(t.puts).toHaveLength(1);
    expect(t.saver.state).toBe('saved');
  });

  it('확인한 손실과 같으면 다음 저장에서 다시 묻지 않고, 달라지면 다시 묻는다', async () => {
    let loss = '그림 1건';
    const t = setup({ loss: () => loss });
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    await t.saver.confirm();
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    expect(t.puts).toHaveLength(2);
    loss = '그림 2건';
    t.edit(); await t.saver.tick(); t.wait(2000); await t.saver.tick();
    expect(t.puts).toHaveLength(2);
    expect(t.saver.state).toBe('confirm');
  });

  it('손실 보고 문장: 종류별로 묶어 세고, 없으면 undefined', () => {
    expect(lossMessage([])).toBeUndefined();
    const m = lossMessage([
      { code: 'binaryContentEmptied', subject: 'binaryData', path: 'b1', reason: 'resourceReadFailedOrLimitExceeded' },
      { code: 'binaryContentEmptied', subject: 'binaryData', path: 'b2', reason: 'resourceReadFailedOrLimitExceeded' },
      { code: 'controlOmitted', subject: 'control', path: 's0/p3', reason: 'unsupportedByOutputFormat' },
    ]);
    expect(m).toContain('첨부 데이터가 비어서 저장됨 2건');
    expect(m).toContain('개체가 빠짐 1건');
  });

  it('flush는 기다리지 않고 바로 저장한다', async () => {
    const t = setup();
    t.edit();
    expect(await t.saver.flush()).toBe(true);
    expect(t.puts).toHaveLength(1);
  });

  it('flush는 저장할 것이 없으면 바로 true', async () => {
    expect(await setup().saver.flush()).toBe(true);
  });
});
