import fs from 'fs';
import path from 'path';
import {
  exitWithError,
  getPackageVersion,
  httpRequest,
  normalizeServerUrl,
  omitFlags,
  parseFlags,
  readNebulaConfig,
  sleep,
  tryOpenUrl,
  writeNebulaConfig,
} from './utils';
import {
  buildMiniAppArtifacts,
  ensureMiniappPackageManifest,
  findMiniappWorkspaceRoot,
  readMiniAppConfig,
} from './miniapp';

function uploadError(message: string, fix: string): never {
  return exitWithError(
    `${message}\n${fix}\nhttps://nebula.hector.im/docs/miniapp/development`,
  );
}

async function uploadFetch(
  input: string,
  init: RequestInit,
  fix: string,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(input, init);
  } catch (error) {
    const message = (
      error instanceof Error ? error.message : String(error)
    ).split('\n')[0];
    return uploadError(
      `Could not contact the server: ${message}`,
      'Check the server URL and network connection, then retry.',
    );
  }
  if (!response.ok && response.status !== 401 && response.status !== 403) {
    const detail = (await response.text()).split('\n')[0];
    return uploadError(
      `Server request failed (status ${response.status})${detail ? `: ${detail}` : '.'}`,
      fix,
    );
  }
  return response;
}

function ensureUploadArtifact(filePath: string): void {
  let isFile = false;
  try {
    isFile = fs.statSync(filePath).isFile();
  } catch {
    // Missing or inaccessible output is handled below.
  }
  if (!isFile) {
    uploadError(
      `Missing or invalid build artifact: ${filePath}.`,
      'Check the miniapp build output and rebuild before uploading.',
    );
  }
}

async function ensureAuthenticatedSession(
  serverUrl: string,
  accessToken: string,
): Promise<{
  id: string;
  email: string;
  displayName: string;
}> {
  const response = await uploadFetch(
    `${serverUrl.replace(/\/$/, '')}/auth/me`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      method: 'GET',
    },
    'Check the server URL and server health, then retry.',
  );

  if (response.status === 401 || response.status === 403) {
    const currentConfig = readNebulaConfig();
    writeNebulaConfig({
      ...currentConfig,
      accessToken: undefined,
      user: undefined,
    });
    exitWithError(
      'Saved CLI login is no longer valid. Please run `nebula auth login` again.\nhttps://nebula.hector.im/docs/miniapp/development',
    );
  }

  try {
    return (await response.json()) as {
      id: string;
      email: string;
      displayName: string;
    };
  } catch {
    return uploadError(
      'The server returned an invalid authentication response.',
      'Check that the server URL points to the Nebula API, then retry.',
    );
  }
}

export async function loginPlatform(extraArgs: string[]): Promise<void> {
  const flags = parseFlags(extraArgs);
  const config = readNebulaConfig();
  const serverUrl = normalizeServerUrl(
    flags.server || config.serverUrl || 'http://localhost:3001/api',
  );
  const shouldOpen = flags.open !== 'false';

  const session = await httpRequest<{
    code: string;
    verificationUrl: string;
    expiresAt: string;
    intervalSeconds: number;
  }>(`${serverUrl.replace(/\/$/, '')}/auth/cli/sessions`, {
    method: 'POST',
  });

  console.log('[nebula] Open this URL in your browser to authorize the CLI:');
  console.log(session.verificationUrl);
  console.log(`[nebula] Session code: ${session.code}`);

  if (shouldOpen) {
    try {
      tryOpenUrl(session.verificationUrl);
    } catch {
      // Ignore open failures and keep the manual URL flow.
    }
  }

  const expiresAt = new Date(session.expiresAt).getTime();
  while (Date.now() < expiresAt) {
    const response = await httpRequest<{
      status: 'pending' | 'approved' | 'expired';
      accessToken?: string;
      user?: {
        id: string;
        email: string;
        displayName: string;
      };
    }>(`${serverUrl.replace(/\/$/, '')}/auth/cli/sessions/${session.code}`, {
      method: 'GET',
    });

    if (
      response.status === 'approved' &&
      response.accessToken &&
      response.user
    ) {
      writeNebulaConfig({
        accessToken: response.accessToken,
        serverUrl,
        user: response.user,
      });
      console.log(
        `[nebula] Logged in as ${response.user.displayName} <${response.user.email}>`,
      );
      return;
    }

    if (response.status === 'expired') {
      exitWithError(
        'CLI login session expired. Please run `nebula auth login` again.',
      );
    }

    await sleep((session.intervalSeconds || 2) * 1000);
  }

  exitWithError(
    'CLI login session expired. Please run `nebula auth login` again.',
  );
}

export function logoutPlatform(): void {
  writeNebulaConfig({});
  console.log('[nebula] Logged out');
}

export function configureServer(extraArgs: string[]): void {
  const flags = parseFlags(extraArgs);
  const currentConfig = readNebulaConfig();
  const requestedUrl =
    flags.url || extraArgs.find(arg => !arg.startsWith('--')) || '';

  if (flags.clear === 'true') {
    writeNebulaConfig({
      accessToken: undefined,
      serverUrl: undefined,
      user: undefined,
    });
    console.log('[nebula] Cleared saved server configuration');
    return;
  }

  if (!requestedUrl) {
    if (currentConfig.serverUrl) {
      console.log(`[nebula] Current server: ${currentConfig.serverUrl}`);
    } else {
      console.log('[nebula] No server configured');
    }
    return;
  }

  const nextServerUrl = normalizeServerUrl(requestedUrl);
  const serverChanged = currentConfig.serverUrl !== nextServerUrl;
  writeNebulaConfig({
    ...currentConfig,
    accessToken: serverChanged ? undefined : currentConfig.accessToken,
    serverUrl: nextServerUrl,
    user: serverChanged ? undefined : currentConfig.user,
  });
  console.log(`[nebula] Saved server: ${nextServerUrl}`);
  if (serverChanged && currentConfig.accessToken) {
    console.log('[nebula] Cleared saved login because the server changed');
  }
}

async function zipDirectory(
  dirPath: string,
  outputPath: string,
): Promise<void> {
  const ZipArchive = require('archiver').ZipArchive as any;

  return new Promise((resolve, reject) => {
    const output = fs.createWriteStream(outputPath);
    const archive = new ZipArchive({ zlib: { level: 9 } });
    output.on('close', resolve);
    archive.on('error', reject);
    archive.pipe(output);
    archive.directory(dirPath, false);
    archive.finalize();
  });
}

export async function uploadMiniApp(extraArgs: string[]): Promise<void> {
  const projectRoot = process.cwd();
  const workspaceRoot = findMiniappWorkspaceRoot(projectRoot);
  const flags = parseFlags(extraArgs);
  const config = readNebulaConfig();
  if (flags.server === 'true' || (flags.server && !flags.server.trim())) {
    uploadError(
      'The server URL is empty.',
      'Pass a valid URL with `--server`.',
    );
  }
  const serverUrl = flags.server
    ? normalizeServerUrl(flags.server)
    : config.serverUrl;
  const accessToken = config.accessToken;
  if (!serverUrl || !accessToken) {
    exitWithError(
      'Please configure a server and login first: nebula config server <url> && nebula auth login\nhttps://nebula.hector.im/docs/miniapp/development',
    );
  }

  const currentUser = await ensureAuthenticatedSession(serverUrl, accessToken);
  console.log(
    `[nebula] Authenticated as ${currentUser.displayName} <${currentUser.email}>`,
  );

  const appConfig = readMiniAppConfig(projectRoot);
  ensureMiniappPackageManifest(projectRoot);
  const buildArgs = omitFlags(extraArgs, [
    'server',
    'bundle',
    'bundle-ios',
    'bundle-android',
    'manifest',
    'version',
    'build-number',
    'changelog',
    'channel',
    'release-type',
  ]);
  const builtArtifacts = await buildMiniAppArtifacts(
    projectRoot,
    workspaceRoot,
    appConfig,
    buildArgs,
  );
  const manifestPath = builtArtifacts.manifestPath;
  const iosBundlePath = builtArtifacts.iosBundlePath;
  const androidBundlePath = builtArtifacts.androidBundlePath;
  const iosAssetsDir = builtArtifacts.iosAssetsDir;
  const androidAssetsDir = builtArtifacts.androidAssetsDir;

  ensureUploadArtifact(iosBundlePath);
  ensureUploadArtifact(androidBundlePath);
  ensureUploadArtifact(manifestPath);

  const buildDir = path.join(projectRoot, 'build');
  const iosAssetsZipPath = path.join(buildDir, 'assets-ios.zip');
  const androidAssetsZipPath = path.join(buildDir, 'assets-android.zip');
  await zipDirectory(iosAssetsDir, iosAssetsZipPath);
  await zipDirectory(androidAssetsDir, androidAssetsZipPath);
  ensureUploadArtifact(iosAssetsZipPath);
  ensureUploadArtifact(androidAssetsZipPath);

  const version = flags.version || getPackageVersion(projectRoot);
  const changelog = flags.changelog || '';

  const formData = new FormData();
  formData.append('version', version);
  formData.append('changelog', changelog);
  formData.append('channel', 'stable');
  formData.append('releaseType', 'RELEASE');
  formData.append(
    'bundleIos',
    new Blob([fs.readFileSync(iosBundlePath)]),
    path.basename(iosBundlePath),
  );
  formData.append(
    'bundleAndroid',
    new Blob([fs.readFileSync(androidBundlePath)]),
    path.basename(androidBundlePath),
  );
  formData.append(
    'manifest',
    new Blob([fs.readFileSync(manifestPath)]),
    path.basename(manifestPath),
  );
  formData.append(
    'assetsIos',
    new Blob([fs.readFileSync(iosAssetsZipPath)]),
    'assets-ios.zip',
  );
  formData.append(
    'assetsAndroid',
    new Blob([fs.readFileSync(androidAssetsZipPath)]),
    'assets-android.zip',
  );

  writeNebulaConfig({
    ...config,
    serverUrl,
  });

  const uploadResponse = await uploadFetch(
    `${serverUrl.replace(/\/$/, '')}/mini-apps/by-app-id/${appConfig.appId}/versions/upload`,
    {
      body: formData,
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      method: 'POST',
    },
    'Check that the app ID exists on the configured server and the version is new, then retry.',
  );
  if (!uploadResponse.ok) {
    uploadError(
      `Upload rejected (status ${uploadResponse.status}).`,
      'Check your server access and run `nebula auth login` again.',
    );
  }
  const response = (await uploadResponse.json()) as {
    buildNumber: number;
    id: string;
    status: string;
    version: string;
  };

  console.log(
    `[nebula] Uploaded ${appConfig.appId}@${response.version} status=${response.status}`,
  );
}
