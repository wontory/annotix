import { useState } from 'react';

import { isSource, type Source } from '@/entities/image';
import { WorkspacePage } from '@/pages/workspace';
import { type Theme, ThemeProvider } from '@/shared/ui';

const initialSource = (): Source => {
  const q = new URLSearchParams(location.search).get('src');
  return isSource(q) ? q : 'landscape';
};

export function App() {
  const [source, setSource] = useState(initialSource);
  // Labelling happens over images: dark by default, like most image tools.
  const [theme, setTheme] = useState<Theme>('dark');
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
