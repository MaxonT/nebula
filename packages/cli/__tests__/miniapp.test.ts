import { buildMiniAppArtifacts, UserMiniAppConfig } from '../src/miniapp';

describe('miniapp configuration errors', () => {
  const docs = 'https://nebula.hector.im/docs/miniapp/configuration';

  it.each([
    [null, 'JSON object', 'Replace its contents'],
    [{ pages: [] }, 'appId', 'Add a non-empty string'],
    [{ appId: 'example' }, 'pages', 'Add a pages array or object'],
    [
      { appId: 'example', pages: [], updateStrategy: 'invalid' },
      'updateStrategy',
      'Set updateStrategy',
    ],
  ])('explains how to fix %s', async (config, field, fix) => {
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    try {
      await expect(
        buildMiniAppArtifacts('.', '.', config as UserMiniAppConfig, []),
      ).rejects.toThrow('exit');
      expect(exit).toHaveBeenCalledWith(1);
      expect(output).toHaveBeenCalledWith(expect.stringContaining(field));
      expect(output).toHaveBeenCalledWith(expect.stringContaining(fix));
      expect(output).toHaveBeenCalledWith(expect.stringContaining(docs));
    } finally {
      output.mockRestore();
      exit.mockRestore();
    }
  });
});
