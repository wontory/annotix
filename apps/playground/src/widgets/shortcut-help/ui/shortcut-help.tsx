import { css } from '#styled-system/css/index.js';

import { Button, Dialog, Kbd } from '@/shared/ui';

const SHORTCUTS: [string, string][] = [
  ['H / V', '이동 · 선택'],
  ['B / E / P', '박스 · 원/타원 · 폴리곤'],
  ['M / X', '브러시 · 지우개'],
  ['R / W', '자 (거리) · 마술봉'],
  ['1 ~ 4', '클래스 고르기 (선택이 있으면 그 클래스로 변경)'],
  ['Ctrl+Z / Ctrl+Shift+Z', '실행 취소 / 다시 실행'],
  ['Ctrl+C / Ctrl+V', '선택 복사 / 붙여넣기'],
  ['Delete', '선택 삭제'],
  ['Ctrl+] / Ctrl+[', '맨 앞으로 / 맨 뒤로'],
  ['Esc', '드래그 취소 · 선택 해제 · 그리기 취소'],
  ['방향키 (Shift)', '선택 1px (10px) 이동'],
  ['Shift + 드래그', '편집: 비율 유지·축 고정 / 선택 도구 빈 곳: 영역 선택'],
  ['Alt + 드래그', '중심 기준 크기 조절'],
  ['Alt+클릭 · 더블클릭', '꼭짓점 삭제'],
  ['Tab / Shift+Tab', '화면 안의 다음 / 이전 레이블 선택'],
  ['L', '선택 잠금 / 잠금 해제 (잠긴 레이블은 편집·삭제 안 됨)'],
  ['F', '선택으로 이동'],
  ['0', '전체 맞춤'],
  ['[ / ]', '브러시 크기'],
  ['?', '이 도움말'],
];

const s = {
  list: css({
    display: 'grid',
    gridTemplateColumns: 'auto minmax(0, 1fr)',
    alignItems: 'baseline',
    columnGap: 'gap.distinct',
    rowGap: 'gap.related',
    margin: 'padding.none',
    textStyle: 'body.m',
  }),
  key: css({ margin: 'padding.none', whiteSpace: 'nowrap' }),
  desc: css({ margin: 'padding.none', color: 'fg.neutral.muted' }),
  footer: css({ display: 'flex', justifyContent: 'flex-end' }),
};

export function ShortcutHelp({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="단축키"
      footer={
        <div className={s.footer}>
          <Button onClick={onClose}>
            닫기 <Kbd>Esc</Kbd>
          </Button>
        </div>
      }
    >
      <dl className={s.list}>
        {SHORTCUTS.map(([k, v]) => (
          <div key={k} style={{ display: 'contents' }}>
            <dt className={s.key}>
              <Kbd>{k}</Kbd>
            </dt>
            <dd className={s.desc}>{v}</dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
