import { useState } from 'react';

import { isSource } from '@/entities/image';
import type { Source } from '@/entities/image';
import { WorkspacePage } from '@/pages/workspace';
import { ThemeProvider, useTheme } from '@/shared/ui';

const initialSource = (): Source => {
  const requested = new URLSearchParams(location.search).get('src');
  return isSource(requested) ? requested : 'landscape';
};

export function App() {
  const [source, setSource] = useState(initialSource);
  const [theme, setTheme] = useTheme();
  return (
    <ThemeProvider theme={theme}>
      {/* A new source is a new workspace: fresh engine, viewer and history. */}
      <WorkspacePage
        key={source}
        source={source}
        onSource={setSource}
        theme={theme}
        onTheme={setTheme}
      />
    </ThemeProvider>
  );
}
