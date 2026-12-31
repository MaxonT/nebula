import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  buildMiniAppArtifacts,
  runMiniApp,
  UserMiniAppConfig,
} from '../src/miniapp';
import { uploadMiniApp } from '../src/platform';
import * as utils from '../src/utils';

describe('miniapp configuration errors', () => {
  const docs = 'https://nebula.hector.im/docs/miniapp/configuration';

  it.each([
    [null, 'JSON object', 'Replace its contents'],
    [{ pages: [] }, 'appId', 'Add a non-empty string'],
    [{ appId: 'example' }, 'pages', 'Add a pages array or object'],
    [
      { appId: 'example', pages: [], entryPagePath: 5 },
      'entryPagePath',
      'Set entryPagePath',
    ],
    [{ appId: 'example', pages: [5] }, 'pages array', 'page path string'],
    [
      { appId: 'example', pages: [] },
      'pages array is empty',
      'Add at least one page',
    ],
    [
      { appId: 'example', pages: ['home'], updateStrategy: 'invalid' },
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

  it('explains an invalid page route', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebula-test-'));
    const page = path.join(dir, 'src', 'pages', 'home');
    fs.mkdirSync(page, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    fs.writeFileSync(
      path.join(page, 'page.config.ts'),
      'export default { route: 123 };',
    );
    const workspace = jest
      .spyOn(utils, 'findWorkspaceRoot')
      .mockReturnValue(dir);
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    try {
      await expect(
        buildMiniAppArtifacts(dir, dir, { appId: 'example', pages: ['home'] }, []),
      ).rejects.toThrow('exit');
      expect(output).toHaveBeenCalledWith(
        expect.stringContaining('Set route to a string'),
      );
      expect(output).toHaveBeenCalledWith(expect.stringContaining(docs));
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      workspace.mockRestore();
      output.mockRestore();
      exit.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(['{invalid', 'null', '[]', '3'])(
    'explains invalid workspace package manifest %s',
    async contents => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebula-test-'));
      fs.writeFileSync(path.join(dir, 'package.json'), contents);
      const cwd = jest.spyOn(process, 'cwd').mockReturnValue(dir);
      const output = jest.spyOn(console, 'error').mockImplementation(() => {});
      const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('exit');
      });
      try {
        await expect(runMiniApp('build', [])).rejects.toThrow('exit');
        expect(output).toHaveBeenCalledWith(
          expect.stringContaining('valid, readable JSON'),
        );
        expect(output).toHaveBeenCalledWith(
          expect.stringContaining('https://nebula.hector.im/docs/miniapp/directory-structure'),
        );
        expect(exit).toHaveBeenCalledWith(1);
      } finally {
        cwd.mockRestore();
        output.mockRestore();
        exit.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it('explains a missing React Native executable', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebula-test-'));
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    try {
      await expect(
        buildMiniAppArtifacts(dir, dir, { appId: 'example', pages: { '/': 'Home' } }, []),
      ).rejects.toThrow('exit');
      expect(output).toHaveBeenCalledWith(
        expect.stringContaining('Install the project dependencies'),
      );
      expect(output).toHaveBeenCalledWith(
        expect.stringContaining('https://nebula.hector.im/docs/miniapp/development'),
      );
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      output.mockRestore();
      exit.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    [undefined, 'Missing configuration', 'Add an app.json file'],
    ['{invalid', 'Failed to parse', 'Fix the JSON'],
    ['directory', 'Failed to read', 'readable file'],
  ])('explains upload configuration errors', async (content, error, fix) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebula-test-'));
    if (content === 'directory') {
      fs.mkdirSync(path.join(dir, 'app.json'));
    } else if (content !== undefined) {
      fs.writeFileSync(path.join(dir, 'app.json'), content);
    }
    const cwd = jest.spyOn(process, 'cwd').mockReturnValue(dir);
    const workspace = jest
      .spyOn(utils, 'findWorkspaceRoot')
      .mockReturnValue(dir);
    const config = jest.spyOn(utils, 'readNebulaConfig').mockReturnValue({
      serverUrl: 'https://example.invalid/api',
      accessToken: 'test-token',
    });
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        displayName: 'Test',
        email: 'test@example.invalid',
      }),
    } as Response);
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    try {
      await expect(uploadMiniApp([])).rejects.toThrow('exit');
      expect(exit).toHaveBeenCalledWith(1);
      expect(output).toHaveBeenCalledWith(expect.stringContaining(error));
      expect(output).toHaveBeenCalledWith(expect.stringContaining(fix));
      expect(output).toHaveBeenCalledWith(expect.stringContaining(docs));
    } finally {
      cwd.mockRestore();
      workspace.mockRestore();
      config.mockRestore();
      fetchMock.mockRestore();
      output.mockRestore();
      exit.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
