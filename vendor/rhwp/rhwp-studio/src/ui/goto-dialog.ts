import type { CommandServices } from '@/command/types';
import type { BookmarkInfo } from '@/core/types';
import { ModalDialog } from './dialog';
import { pageIndexOfPrinted } from './goto-page-number';

// [hwpRo] 쪽 찾아가기 기준. 'printed'(기본)는 문서에 표시된 쪽 번호(deepRFP 방식: 표지 다음부터 1쪽이면 1 → 그 쪽),
// 'order'는 원래 rhwp 방식(앞에서부터 n번째 쪽). 사용자가 대화상자에서 바꾸고, 브라우저에 기억한다 (사용자 요청 2026-11-03)
type PageMode = 'printed' | 'order';
const PAGE_MODE_KEY = 'hwpro-goto-page-mode';
function loadPageMode(): PageMode {
  try {
    return localStorage.getItem(PAGE_MODE_KEY) === 'order' ? 'order' : 'printed';
  } catch {
    return 'printed';
  }
}


/**
 * 찾아가기 대화상자 — 쪽/책갈피 탭으로 이동 위치 선택
 */
export class GotoDialog extends ModalDialog {
  private services: CommandServices;
  private pageInput!: HTMLInputElement;
  private statusLabel!: HTMLSpanElement;
  private activeTab: 'page' | 'bookmark' = 'page';
  private pagePanel!: HTMLElement;
  private bookmarkPanel!: HTMLElement;
  private tabBtnPage!: HTMLButtonElement;
  private tabBtnBookmark!: HTMLButtonElement;
  private bookmarkList!: HTMLElement;
  private selectedBookmark: BookmarkInfo | null = null;
  private pageEnterHandler: ((e: KeyboardEvent) => void) | null = null;
  private pageMode: PageMode = loadPageMode();
  private pageNumbers: number[] = [];
  private rangeLabel!: HTMLSpanElement;
  private modeCheck!: HTMLInputElement;

  constructor(services: CommandServices, tab?: 'page' | 'bookmark') {
    super('찾아가기', 300);
    this.services = services;
    if (tab) this.activeTab = tab;
  }

  protected createBody(): HTMLElement {
    const body = document.createElement('div');
    body.className = 'goto-dialog-body';

    // ─── 탭 바 ───
    const tabBar = document.createElement('div');
    tabBar.className = 'goto-tab-bar';

    this.tabBtnPage = document.createElement('button');
    this.tabBtnPage.className = 'goto-tab-btn';
    this.tabBtnPage.textContent = '쪽';
    this.tabBtnPage.addEventListener('click', () => this.switchTab('page'));

    this.tabBtnBookmark = document.createElement('button');
    this.tabBtnBookmark.className = 'goto-tab-btn';
    this.tabBtnBookmark.textContent = '책갈피';
    this.tabBtnBookmark.addEventListener('click', () => this.switchTab('bookmark'));

    tabBar.appendChild(this.tabBtnPage);
    tabBar.appendChild(this.tabBtnBookmark);
    body.appendChild(tabBar);

    // ─── 쪽 패널 ───
    this.pagePanel = document.createElement('div');
    this.pagePanel.className = 'goto-panel';

    const totalPages = this.services.wasm.pageCount;
    const row = document.createElement('div');
    row.className = 'dialog-row';
    const label = document.createElement('label');
    label.textContent = '쪽 번호:';
    label.style.width = '60px';
    this.pageInput = document.createElement('input');
    this.pageInput.type = 'number';
    this.pageInput.min = '1';
    this.pageInput.max = String(totalPages);
    this.pageInput.value = '1';
    this.pageInput.style.width = '80px';
    this.pageInput.style.height = '24px';
    this.pageInput.style.border = '1px solid #aaa';
    this.pageInput.style.padding = '0 4px';
    this.pageInput.style.fontSize = '12px';

    const rangeLabel = document.createElement('span');
    rangeLabel.textContent = ` / ${totalPages}쪽`;
    rangeLabel.style.color = '#666';
    this.rangeLabel = rangeLabel;

    row.appendChild(label);
    row.appendChild(this.pageInput);
    row.appendChild(rangeLabel);
    this.pagePanel.appendChild(row);

    // [hwpRo] 표시 쪽 번호 기준 켜고 끄기
    const modeRow = document.createElement('label');
    modeRow.className = 'goto-page-mode';
    modeRow.style.cssText = 'display:flex;align-items:center;gap:4px;font-size:11px;color:#444;margin-top:6px;cursor:pointer';
    this.modeCheck = document.createElement('input');
    this.modeCheck.type = 'checkbox';
    this.modeCheck.checked = this.pageMode === 'printed';
    this.modeCheck.addEventListener('change', () => this.setPageMode(this.modeCheck.checked ? 'printed' : 'order'));
    modeRow.append(this.modeCheck, document.createTextNode('문서에 표시된 쪽 번호로 찾기'));
    modeRow.title = '켜면 쪽 아래에 찍힌 번호로, 끄면 앞에서부터 센 순서로 찾아갑니다.';
    this.pagePanel.appendChild(modeRow);

    this.statusLabel = document.createElement('div');
    this.statusLabel.style.color = '#c00';
    this.statusLabel.style.fontSize = '11px';
    this.statusLabel.style.marginTop = '4px';
    this.pagePanel.appendChild(this.statusLabel);
    body.appendChild(this.pagePanel);

    // ─── 책갈피 패널 ───
    this.bookmarkPanel = document.createElement('div');
    this.bookmarkPanel.className = 'goto-panel';

    this.bookmarkList = document.createElement('div');
    this.bookmarkList.className = 'goto-bookmark-list';
    this.bookmarkPanel.appendChild(this.bookmarkList);
    body.appendChild(this.bookmarkPanel);

    this.switchTab(this.activeTab);
    return body;
  }

  private switchTab(tab: 'page' | 'bookmark'): void {
    this.activeTab = tab;
    this.tabBtnPage.classList.toggle('active', tab === 'page');
    this.tabBtnBookmark.classList.toggle('active', tab === 'bookmark');
    this.pagePanel.style.display = tab === 'page' ? '' : 'none';
    this.bookmarkPanel.style.display = tab === 'bookmark' ? '' : 'none';
    if (tab === 'bookmark') {
      this.refreshBookmarks();
    }
  }

  private refreshBookmarks(): void {
    this.bookmarkList.replaceChildren();
    this.selectedBookmark = null;
    const bookmarks = this.services.wasm.getBookmarks();
    if (bookmarks.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'color:#999;font-size:11px;padding:12px;text-align:center';
      empty.textContent = '등록된 책갈피가 없습니다.';
      this.bookmarkList.appendChild(empty);
      return;
    }
    // 이름순 정렬
    bookmarks.sort((a, b) => a.name.localeCompare(b.name));
    for (const bm of bookmarks) {
      const item = document.createElement('div');
      item.className = 'goto-bookmark-item';
      item.textContent = bm.name || '(이름 없음)';
      item.addEventListener('click', () => {
        this.bookmarkList.querySelectorAll('.goto-bookmark-item').forEach(el => el.classList.remove('selected'));
        item.classList.add('selected');
        this.selectedBookmark = bm;
      });
      item.addEventListener('dblclick', () => {
        this.selectedBookmark = bm;
        this.moveToBookmark();
      });
      this.bookmarkList.appendChild(item);
    }
  }

  private moveToBookmark(): void {
    if (!this.selectedBookmark) return;
    const bm = this.selectedBookmark;
    const ih = this.services.getInputHandler();
    if (!ih) { this.hide(); return; }

    if (!this.tryMoveCursor(ih, bm.sec, bm.para, bm.charPos)) {
      // 표 문단 등 커서 이동 불가 → 인접 문단 탐색
      this.fallbackMove(ih, bm.sec, bm.para);
    }
    this.hide();
  }

  /** moveCursorTo 래퍼 — 성공하면 true */
  private tryMoveCursor(ih: any, sec: number, para: number, offset: number): boolean {
    return ih.moveCursorTo({ sectionIndex: sec, paragraphIndex: para, charOffset: offset });
  }

  /** 지정 문단 전후 ±5 범위에서 커서 이동 가능한 문단을 찾아 결과를 반환한다. */
  private fallbackMove(ih: any, sec: number, para: number): boolean {
    for (let d = 1; d <= 5; d++) {
      if (this.tryMoveCursor(ih, sec, para + d, 0)) return true;
      if (para - d >= 0 && this.tryMoveCursor(ih, sec, para - d, 0)) return true;
    }
    return false;
  }

  show(): void {
    super.show();
    this.installPageEnterHandler();
    this.pageNumbers = Array.from({ length: this.services.wasm.pageCount }, (_, i) => this.services.wasm.getPageInfo(i).pageNumber ?? i + 1);
    this.setPageMode(this.pageMode, false);
    if (this.activeTab === 'page') {
      this.pageInput.focus();
      this.pageInput.select();
    }
  }

  // [hwpRo] 기준에 맞춰 범위 안내와 입력 칸의 처음 값(지금 커서가 있는 쪽)을 바꾼다
  private setPageMode(mode: PageMode, remember = true): void {
    this.pageMode = mode;
    if (remember) {
      try {
        localStorage.setItem(PAGE_MODE_KEY, mode);
      } catch {
        // 저장소를 못 쓰면 이번 대화상자에서만
      }
    }
    const total = this.pageNumbers.length;
    const printed = mode === 'printed';
    this.pageInput.min = printed ? String(Math.min(...this.pageNumbers, 1)) : '1';
    this.pageInput.max = String(printed ? Math.max(...this.pageNumbers, 1) : total);
    this.rangeLabel.textContent = printed ? ` (표시 번호, 전체 ${total}쪽)` : ` / ${total}쪽`;
    this.statusLabel.textContent = '';
    const ih = this.services.getInputHandler();
    if (ih) {
      const pos = ih.getCursorPosition();
      const pageResult = this.services.wasm.getPageOfPosition(pos.sectionIndex, pos.paragraphIndex);
      if (pageResult.ok && pageResult.page != null) {
        this.pageInput.value = String(printed ? this.pageNumbers[pageResult.page] ?? pageResult.page + 1 : pageResult.page + 1);
      }
    }
  }

  hide(): void {
    this.removePageEnterHandler();
    super.hide();
    // 모달 input이 제거되면 키보드 포커스가 문서 밖으로 빠진다. InputHandler는 active인
    // 동안 전역 단축키를 양보하므로 textarea에 다시 포커스하지 않으면 Option+G를 비롯한
    // 편집 단축키가 다음 입력에서 사라진다.
    this.services.getInputHandler()?.focus();
  }

  private installPageEnterHandler(): void {
    if (this.pageEnterHandler) return;
    this.pageEnterHandler = (e: KeyboardEvent) => {
      if (this.activeTab !== 'page') return;
      if (e.target !== this.pageInput) return;
      if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;

      e.preventDefault();
      e.stopPropagation();
      const shouldClose = this.onConfirm();
      if (shouldClose !== false) this.hide();
    };
    document.addEventListener('keydown', this.pageEnterHandler, true);
  }

  private removePageEnterHandler(): void {
    if (!this.pageEnterHandler) return;
    document.removeEventListener('keydown', this.pageEnterHandler, true);
    this.pageEnterHandler = null;
  }

  protected onConfirm(): void | boolean {
    if (this.activeTab === 'bookmark') {
      this.moveToBookmark();
      return;
    }

    const totalPages = this.services.wasm.pageCount;
    const pageNum = parseInt(this.pageInput.value, 10);

    let globalPage: number;
    if (this.pageMode === 'printed') {
      globalPage = isNaN(pageNum) ? -1 : pageIndexOfPrinted(this.pageNumbers, pageNum);
      if (globalPage < 0) {
        this.statusLabel.textContent = `${isNaN(pageNum) ? '' : `${pageNum}쪽으로 표시된 쪽이 없습니다. `}문서에 표시된 쪽 번호를 입력하세요.`;
        return false;
      }
    } else {
      if (isNaN(pageNum) || pageNum < 1 || pageNum > totalPages) {
        this.statusLabel.textContent = `1~${totalPages} 범위의 쪽 번호를 입력하세요.`;
        return false;
      }
      globalPage = pageNum - 1;
    }
    const posResult = this.services.wasm.getPositionOfPage(globalPage);
    if (!posResult.ok) {
      this.statusLabel.textContent = '해당 쪽을 찾을 수 없습니다.';
      return false;
    }

    // 표가 쪽의 첫 항목이면 해당 상위 문단에 커서를 둘 수 없을 수 있다. 화면 이동은
    // 커서 배치와 독립적으로 먼저 완료해야 대형 문서의 후반부도 항상 표시된다.
    if (!this.services.gotoPage(globalPage)) {
      this.statusLabel.textContent = '해당 쪽으로 화면을 이동할 수 없습니다.';
      return false;
    }

    const ih = this.services.getInputHandler();
    if (!ih) {
      this.statusLabel.textContent = '문서 입력기를 찾을 수 없습니다.';
      return false;
    }

    // 화면 이동이 성공한 경우에만 각주 편집 컨텍스트를 끝낸다. 이동이 실패하면 사용자는
    // 기존 각주를 계속 편집할 수 있어야 하고, 본문 커서는 아래에서만 배치해야 한다.
    ih.exitFootnoteModeForBodyNavigation();
    const moved = this.tryMoveCursor(
      ih,
      posResult.sec!,
      posResult.para!,
      posResult.charOffset ?? 0,
    ) || this.fallbackMove(ih, posResult.sec!, posResult.para!);
    if (!moved) {
      // 화면은 대상 쪽으로 이동했지만 커서를 놓을 문단을 찾지 못했다. 다음 입력을
      // 허용하려 모달을 유지한다.
      this.statusLabel.textContent = '해당 쪽의 커서 위치를 찾을 수 없습니다. 쪽 번호를 다시 입력하세요.';
      this.pageInput.focus();
      this.pageInput.select();
      return false;
    }
  }
}
