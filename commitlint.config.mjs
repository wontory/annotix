export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      ['core', 'pixi', 'osd', 'react', 'edit', 'playground', 'bench', 'docs', 'repo', 'deps'],
    ],
  },
};
