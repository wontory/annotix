import { css } from '#styled-system/css/index.js';

const s = {
  logo: css({ alignSelf: 'center', flexShrink: 0, width: '[20px]', height: '[20px]' }),
};

/** The logo mark, colored by the app theme. Keep in sync with public/logo.svg (favicon, README). */
export function Logo() {
  return (
    <svg className={s.logo} viewBox="0 0 32 32" aria-hidden="true">
      <path
        d="M4 11V6a2 2 0 0 1 2-2h5M21 4h5a2 2 0 0 1 2 2v5M28 21v5a2 2 0 0 1-2 2h-5M11 28H6a2 2 0 0 1-2-2v-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        d="M15.48 23.37A5.2 5.2 0 1 1 11.39 13.86A4 4 0 0 0 14.08 10.83A4 4 0 1 1 21.78 12.92A3 3 0 0 0 22.84 16.33A3.8 3.8 0 0 1 19.42 23.01A5 5 0 0 0 15.48 23.37z"
        fill="#f0386b"
      />
    </svg>
  );
}
