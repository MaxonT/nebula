import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  buildMiniAppArtifacts,
  runMiniApp,
  UserMiniAppConfig,
} from '../src/miniapp';
import * as miniapp from '../src/miniapp';
import { uploadMiniApp } from '../src/platform';
import * as utils from '../src/utils';

jest.mock('archiver', () => ({
  ZipArchive: class {
    output: NodeJS.WritableStream | undefined;
    on(): void {}
    pipe(output: NodeJS.WritableStream): void {
      this.output = output;
    }
    directory(): void {}
    finalize(): void {
      this.output?.end();
    }
  },
}));

describe('miniapp configuration errors', () => {
  const docs = 'https://nebula.hector.im/docs/miniapp/configuration';

  it.each(['artifact', 'directory', 'upload', 'package'])(
    'explains %s failures during upload',
    async failure => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebula-upload-'));
      const ios = path.join(dir, 'ios.bundle');
      const android = path.join(dir, 'android.bundle');
      const manifest = path.join(dir, 'manifest.json');
      const assets = path.join(dir, 'assets');
      fs.mkdirSync(assets);
      fs.mkdirSync(path.join(dir, 'build'));
      fs.writeFileSync(
        path.join(dir, 'app.json'),
        JSON.stringify({ appId: 'example', pages: ['home'] }),
      );
      if (failure !== 'package')
        fs.writeFileSync(path.join(dir, 'package.json'), '{"version":"1.0.0"}');
      if (failure === 'upload' || failure === 'package')
        fs.writeFileSync(ios, 'bundle');
      if (failure === 'directory') fs.mkdirSync(ios);
      fs.writeFileSync(android, 'bundle');
      fs.writeFileSync(manifest, '{}');
      const cwd = jest.spyOn(process, 'cwd').mockReturnValue(dir);
      const workspace = jest
        .spyOn(utils, 'findWorkspaceRoot')
        .mockReturnValue(dir);
      const config = jest.spyOn(utils, 'readNebulaConfig').mockReturnValue({
        serverUrl: 'https://example.invalid/api',
        accessToken: 'token',
      });
      const write = jest
        .spyOn(utils, 'writeNebulaConfig')
        .mockImplementation(() => {});
      const build = jest
        .spyOn(miniapp, 'buildMiniAppArtifacts')
        .mockResolvedValue({
          manifestPath: manifest,
          iosBundlePath: ios,
          androidBundlePath: android,
          iosAssetsDir: assets,
          androidAssetsDir: assets,
        } as any);
      const fetchMock = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            displayName: 'Test',
            email: 'test@example.invalid',
          }),
        } as Response)
        .mockResolvedValueOnce({
          ok: false,
          status: 400,
          text: async () => '',
        } as Response);
      const output = jest.spyOn(console, 'error').mockImplementation(() => {});
      const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('exit');
      });
      try {
        await expect(uploadMiniApp([])).rejects.toThrow('exit');
        const message = String(output.mock.calls[0][0]);
        expect(message).toContain(
          failure === 'upload'
            ? '400'
            : failure === 'package'
              ? 'package manifest'
              : 'artifact',
        );
        expect(message).toContain(
          failure === 'upload'
            ? 'version'
            : failure === 'package'
              ? 'Add a package.json'
              : 'rebuild',
        );
        expect(message).toContain(
          'https://nebula.hector.im/docs/miniapp/development',
        );
        expect(exit).toHaveBeenCalledWith(1);
      } finally {
        cwd.mockRestore();
        workspace.mockRestore();
        config.mockRestore();
        write.mockRestore();
        build.mockRestore();
        fetchMock.mockRestore();
        output.mockRestore();
        exit.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it('gives server guidance for an authentication endpoint failure', async () => {
    const workspace = jest
      .spyOn(utils, 'findWorkspaceRoot')
      .mockReturnValue('.');
    const config = jest.spyOn(utils, 'readNebulaConfig').mockReturnValue({
      serverUrl: 'https://example.invalid/api',
      accessToken: 'token',
    });
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: false,
      status: 500,
      text: async () => '',
    } as Response);
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    try {
      await expect(uploadMiniApp([])).rejects.toThrow('exit');
      const message = String(output.mock.calls[0][0]);
      expect(message).toContain('500');
      expect(message).toContain('server health');
      expect(message).not.toContain('app ID');
      expect(message).toContain(
        'https://nebula.hector.im/docs/miniapp/development',
      );
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      workspace.mockRestore();
      config.mockRestore();
      fetchMock.mockRestore();
      output.mockRestore();
      exit.mockRestore();
    }
  });

  it.each([' ', '', undefined])(
    'explains an empty upload server URL %s',
    async value => {
      const workspace = jest
        .spyOn(utils, 'findWorkspaceRoot')
        .mockReturnValue('.');
      const config = jest
        .spyOn(utils, 'readNebulaConfig')
        .mockReturnValue({ accessToken: 'token' });
      const output = jest.spyOn(console, 'error').mockImplementation(() => {});
      const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('exit');
      });
      try {
        await expect(
          uploadMiniApp(
            value === undefined ? ['--server'] : ['--server', value],
          ),
        ).rejects.toThrow('exit');
        const message = String(output.mock.calls[0][0]);
        expect(message).toContain('server');
        expect(message).toContain('URL');
        expect(message).toContain(
          'https://nebula.hector.im/docs/miniapp/development',
        );
        expect(exit).toHaveBeenCalledWith(1);
      } finally {
        workspace.mockRestore();
        config.mockRestore();
        output.mockRestore();
        exit.mockRestore();
      }
    },
  );

  it('explains a non-JSON authentication response', async () => {
    const workspace = jest
      .spyOn(utils, 'findWorkspaceRoot')
      .mockReturnValue('.');
    const config = jest
      .spyOn(utils, 'readNebulaConfig')
      .mockReturnValue({
        serverUrl: 'https://example.invalid/api',
        accessToken: 'token',
      });
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    } as Response);
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    try {
      await expect(uploadMiniApp([])).rejects.toThrow('exit');
      const message = String(output.mock.calls[0][0]);
      expect(message).toContain('invalid authentication response');
      expect(message).toContain('server URL');
      expect(message).toContain(
        'https://nebula.hector.im/docs/miniapp/development',
      );
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      workspace.mockRestore();
      config.mockRestore();
      fetchMock.mockRestore();
      output.mockRestore();
      exit.mockRestore();
    }
  });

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

  it('omits the require stack when a page config import fails', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebula-test-'));
    const page = path.join(dir, 'src', 'pages', 'home');
    fs.mkdirSync(page, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    fs.writeFileSync(
      path.join(page, 'page.config.ts'),
      "require('missing-nebula-test-dependency'); export default {};",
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
        buildMiniAppArtifacts(
          dir,
          dir,
          { appId: 'example', pages: ['home'] },
          [],
        ),
      ).rejects.toThrow('exit');
      const message = String(output.mock.calls[0][0]);
      expect(message).toContain('missing-nebula-test-dependency');
      expect(message).toContain(docs);
      expect(message).not.toContain('Require stack:');
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      workspace.mockRestore();
      output.mockRestore();
      exit.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('explains a missing Android runner command', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebula-test-'));
    const runner = path.join(dir, 'packages', 'dev-runner');
    const bin = path.join(dir, 'node_modules', '.bin');
    fs.mkdirSync(runner, { recursive: true });
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(runner, 'package.json'), '{}');
    fs.writeFileSync(path.join(dir, 'package.json'), '{}');
    fs.writeFileSync(
      path.join(dir, 'app.json'),
      JSON.stringify({ appId: 'example', pages: { '/': 'Home' } }),
    );
    fs.writeFileSync(path.join(bin, 'react-native'), '');
    const cwd = jest.spyOn(process, 'cwd').mockReturnValue(dir);
    const workspace = jest
      .spyOn(utils, 'findWorkspaceRoot')
      .mockReturnValue(dir);
    const spawn = jest.spyOn(utils, 'spawnProcess').mockResolvedValue();
    const detached = jest
      .spyOn(utils, 'spawnDetachedProcess')
      .mockImplementation((command, _args, _cwd, onError) => {
        if (command === 'adb') onError?.(new Error('ENOENT'));
      });
    const output = jest.spyOn(console, 'error').mockImplementation(() => {});
    const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    jest.useFakeTimers();
    try {
      await runMiniApp('dev', ['--platform', 'android']);
      expect(() => jest.advanceTimersByTime(8000)).toThrow('exit');
      expect(output).toHaveBeenCalledWith(expect.stringContaining('adb'));
      expect(output).toHaveBeenCalledWith(
        expect.stringContaining(
          'https://nebula.hector.im/docs/miniapp/dev-runner',
        ),
      );
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      jest.useRealTimers();
      cwd.mockRestore();
      workspace.mockRestore();
      spawn.mockRestore();
      detached.mockRestore();
      output.mockRestore();
      exit.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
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
        buildMiniAppArtifacts(
          dir,
          dir,
          { appId: 'example', pages: ['home'] },
          [],
        ),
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
          expect.stringContaining(
            'https://nebula.hector.im/docs/miniapp/directory-structure',
          ),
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
        buildMiniAppArtifacts(
          dir,
          dir,
          { appId: 'example', pages: { '/': 'Home' } },
          [],
        ),
      ).rejects.toThrow('exit');
      expect(output).toHaveBeenCalledWith(
        expect.stringContaining('Install the project dependencies'),
      );
      expect(output).toHaveBeenCalledWith(
        expect.stringContaining(
          'https://nebula.hector.im/docs/miniapp/development',
        ),
      );
      expect(exit).toHaveBeenCalledWith(1);
    } finally {
      output.mockRestore();
      exit.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  (process.platform === 'win32' ? it.skip : it)(
    'explains a non-executable React Native binary',
    async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebula-test-'));
      const bin = path.join(dir, 'node_modules', '.bin');
      fs.mkdirSync(bin, { recursive: true });
      fs.writeFileSync(path.join(dir, 'package.json'), '{"workspaces":[]}');
      fs.writeFileSync(
        path.join(dir, 'app.json'),
        JSON.stringify({ appId: 'example', pages: { '/': 'Home' } }),
      );
      fs.writeFileSync(path.join(bin, 'react-native'), '', { mode: 0o644 });
      const cwd = jest.spyOn(process, 'cwd').mockReturnValue(dir);
      const output = jest.spyOn(console, 'error').mockImplementation(() => {});
      const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('exit');
      });
      try {
        await expect(runMiniApp('dev', ['--no-runner'])).rejects.toThrow(
          'exit',
        );
        expect(output).toHaveBeenCalledWith(
          expect.stringContaining('executable permissions'),
        );
        expect(output).toHaveBeenCalledWith(
          expect.stringContaining(
            'https://nebula.hector.im/docs/miniapp/development',
          ),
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
  it.each([undefined, 401, 403])(
    'explains upload authentication failure %s',
    async status => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nebula-test-'));
      const cwd = jest.spyOn(process, 'cwd').mockReturnValue(dir);
      const workspace = jest
        .spyOn(utils, 'findWorkspaceRoot')
        .mockReturnValue(dir);
      const config = jest.spyOn(utils, 'readNebulaConfig').mockReturnValue(
        status === undefined
          ? {}
          : {
              serverUrl: 'https://example.invalid/api',
              accessToken: 'expired',
            },
      );
      const write = jest
        .spyOn(utils, 'writeNebulaConfig')
        .mockImplementation(() => {});
      const fetchMock = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue({ ok: false, status } as Response);
      const output = jest.spyOn(console, 'error').mockImplementation(() => {});
      const exit = jest.spyOn(process, 'exit').mockImplementation(() => {
        throw new Error('exit');
      });
      try {
        await expect(uploadMiniApp([])).rejects.toThrow('exit');
        expect(exit).toHaveBeenCalledWith(1);
        expect(output).toHaveBeenCalledWith(
          expect.stringContaining('nebula auth login'),
        );
        expect(output).toHaveBeenCalledWith(
          expect.stringContaining(
            'https://nebula.hector.im/docs/miniapp/development',
          ),
        );
      } finally {
        cwd.mockRestore();
        workspace.mockRestore();
        config.mockRestore();
        write.mockRestore();
        fetchMock.mockRestore();
        output.mockRestore();
        exit.mockRestore();
        fs.rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
