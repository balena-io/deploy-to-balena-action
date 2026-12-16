import * as core from '@actions/core';
import { exec } from '@actions/exec';
import * as balena from 'balena-sdk';
import { spawn } from 'child_process';
import { mkdtempSync } from 'fs';
import { homedir, tmpdir } from 'os';
import { join } from 'path';

import type { Release } from './types';

const TagKeyMap = {
	sha: 'balena-ci-commit-sha',
	pullRequestId: 'balena-ci-id',
	tag: 'balena-ci-git-tag',
};

type Tags = {
	sha: string;
	pullRequestId?: number;
	tag?: string;
};

type BuildOptions = {
	noCache: boolean;
	draft: boolean;
	tags: Tags;
	multiDockerignore: boolean;
	debug: boolean;
	note: string;
	dockerfile: string;
};

const DEFAULT_BUILD_OPTIONS: Partial<BuildOptions> = {
	draft: true,
	noCache: false,
	multiDockerignore: false,
	debug: false,
	note: '',
	dockerfile: '',
};

let sdk: ReturnType<typeof balena.getSdk> | null = null;

// Environment variables the balena CLI needs. Everything else, in particular
// INPUT_* (action inputs such as the API and GitHub tokens), BALENA_TOKEN,
// REGISTRY_SECRETS and the Actions runtime tokens, is withheld from it because
// the CLI reads and uploads untrusted repository content.
const CLI_ENV_ALLOWLIST = [
	'PATH',
	'HOME',
	'USER',
	'LANG',
	'LC_ALL',
	'TERM',
	'TZ',
	'TMPDIR',
	'HTTP_PROXY',
	'HTTPS_PROXY',
	'NO_PROXY',
	'http_proxy',
	'https_proxy',
	'no_proxy',
	'NODE_EXTRA_CA_CERTS',
	'SSL_CERT_FILE',
	'SSL_CERT_DIR',
];

function getDataDirectory(): string {
	return process.env.BALENARC_DATA_DIRECTORY || join(homedir(), '.balena');
}

let cliCwd: string | null = null;

// Options for every balena CLI child process. It runs from an empty directory
// so it never loads a balenarc.yml or resinrc.yml from the repository, and it
// gets only the environment it needs.
function getCliProcessOptions(): {
	cwd: string;
	env: { [key: string]: string };
} {
	if (!cliCwd) {
		cliCwd = mkdtempSync(join(tmpdir(), 'balena-cli-'));
	}
	const env: { [key: string]: string } = {};
	for (const [key, value] of Object.entries(process.env)) {
		if (
			value !== undefined &&
			(CLI_ENV_ALLOWLIST.includes(key) || key.startsWith('BALENARC_'))
		) {
			env[key] = value;
		}
	}
	return { cwd: cliCwd, env };
}

export async function init(endpoint: string, token: string) {
	core.info(`Initializing SDK for https://api.${endpoint}`);
	// Specify API endpoint and token storage explicitly so that no settings
	// file can redirect where the token is sent or stored
	sdk = balena.getSdk({
		apiUrl: `https://api.${endpoint}/`,
		dataDirectory: getDataDirectory(),
	});
	// Authenticate client with token
	await sdk.auth.loginWithToken(token);
}

export async function push(
	fleet: string,
	source: string,
	useCache: boolean,
	options: Partial<BuildOptions>,
): Promise<Release['id']> {
	if (process.env.GITHUB_ACTIONS === 'false') {
		core.debug('Not pushing source to builders because action is false.');
		return 1910442; // Do not actually build if this code is not being ran by Github
	}

	const buildOpt = {
		...DEFAULT_BUILD_OPTIONS,
		...options,
	} as BuildOptions;

	// Check if we want to use a cache release
	if (useCache) {
		core.info('Checking if a release has already been built.');
		const tags: Tags = {
			sha: buildOpt.tags.sha,
			pullRequestId: buildOpt.tags.pullRequestId,
		};
		try {
			const cachedRelease = await getReleaseByTags(fleet, tags);
			core.info('Found existing release.');
			// Found an existing release matching this SHA
			return cachedRelease.id;
		} catch (e: any) {
			if (e.message !== 'Did not find any matching releases') {
				throw e;
			}
			// Release was not found so continue to build
			core.info('Did not find existing release so building a new one.');
		}
	}

	const pushOpt = [
		'push',
		fleet,
		'--source',
		source,
		'--release-tag',
		...Object.entries(buildOpt.tags).flatMap(([key, value]) => [
			TagKeyMap[key as keyof typeof TagKeyMap],
			typeof value === 'string' && value.includes(' ')
				? `"${value}"`
				: String(value),
		]),
	];

	if (buildOpt.draft) {
		pushOpt.push('--draft');
	}

	if (buildOpt.noCache) {
		pushOpt.push('--nocache');
	}

	if (buildOpt.multiDockerignore) {
		pushOpt.push('--multi-dockerignore');
	}

	if (buildOpt.debug) {
		pushOpt.push('--debug');
	}

	if (buildOpt.note.trim()) {
		pushOpt.push('--note');

		// sanitize note string to escape quotes
		const note = buildOpt.note.trim().replace(/"/g, '\\"').replace(/'/g, "\\'");
		pushOpt.push(note);
	}

	if (buildOpt.dockerfile.trim()) {
		pushOpt.push('--dockerfile');
		pushOpt.push(buildOpt.dockerfile.trim());
	}

	let releaseId: string | null = null;

	return new Promise((resolve, reject) => {
		core.debug(`balena ${pushOpt.join(' ')}`);

		const buildProcess = spawn('balena', pushOpt, {
			stdio: 'pipe',
			...getCliProcessOptions(),
		});

		buildProcess.stdout.setEncoding('utf8');

		buildProcess.stdout.on('data', (data: Buffer) => {
			const msg = stripAnsi(data.toString());
			// Ignore logging messages if they are progress bar lines since they don't display correctly
			if (!isProgressBar(msg) && !isEmptyCharacter(msg)) {
				core.info(msg);
			}
			const match = msg.match(/Release: .{32} \(id: (\d*)\)/);
			if (match) {
				releaseId = match[1];
			}
		});

		buildProcess.stderr.on('data', (data: Buffer) => {
			core.error(stripAnsi(data.toString()));
		});

		process.on('SIGTERM', () => {
			buildProcess.kill('SIGINT');
		});

		process.on('SIGINT', () => {
			buildProcess.kill('SIGINT');
		});

		buildProcess.on('exit', (code: number) => {
			if (code !== 0) {
				reject('Build process returned non-0 exit code');
				return;
			}
			core.info('Build process returned 0 exit code');
			if (releaseId) {
				resolve(parseInt(releaseId, 10));
			} else {
				reject('Was unable to find release ID from the build process.');
			}
		});
	});
}

export async function getReleaseByTags(
	fleet: string,
	tags: Tags,
): Promise<Release> {
	if (!sdk) {
		throw new Error('balena SDK has not been initialized');
	}

	core.debug(
		`Getting Release for ${fleet} fleet with Tag values: ${JSON.stringify(
			tags,
		)}`,
	);

	// Filters on commit SHA tag
	const shaFilter = {
		$any: {
			$alias: 'rt',
			$expr: {
				rt: {
					tag_key: 'balena-ci-commit-sha',
					value: tags.sha,
				},
			},
		},
	};
	// If a PR ID is passed in the tags then filter on that and SHA
	const filter = tags.pullRequestId
		? {
				// Filters on Pull Request ID as well as SHA
				status: 'success',
				$and: [
					{
						release_tag: {
							$any: {
								$alias: 'rt',
								$expr: {
									rt: {
										tag_key: 'balena-ci-id',
										value: tags.pullRequestId.toString(),
									},
								},
							},
						},
					},
					{ release_tag: shaFilter },
				],
			}
		: {
				status: 'success',
				release_tag: shaFilter,
			};
	const application = await sdk.models.release.getAllByApplication(fleet, {
		$top: 1,
		$select: ['id', 'is_final'],
		$filter: filter,
		$orderby: { created_at: 'desc' },
	});

	if (application.length !== 1) {
		throw new Error('Did not find any matching releases');
	}

	return {
		id: application[0].id,
		isFinal: application[0].is_final,
	};
}

// https://www.balena.io/docs/reference/sdk/node-sdk/#balena.models.release.get
export async function getReleaseVersion(releaseId: number): Promise<string> {
	if (!sdk) {
		throw new Error('balena SDK has not been initialized');
	}

	core.debug(`Getting version for release ID ${releaseId}`);

	const release = await sdk.models.release.get(releaseId, {
		$select: 'raw_version',
	});

	if (!release.raw_version) {
		throw new Error(`Release raw_version returned empty!`);
	}

	core.debug(`Release version is ${release.raw_version}`);

	return release.raw_version;
}

export async function finalize(releaseId: number): Promise<void> {
	if (
		(await exec(
			'balena',
			['release', 'finalize', releaseId.toString()],
			getCliProcessOptions(),
		)) !== 0
	) {
		throw new Error(`Failed to finalize release ${releaseId}.`);
	}
}

function stripAnsi(logLine: string): string {
	return logLine.replace(
		// eslint-disable-next-line no-control-regex -- We need to check for ansi control codes specifically
		/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g,
		'',
	);
}

function isEmptyCharacter(line: string): boolean {
	return line.length === 0;
}

function isProgressBar(line: string): boolean {
	return line.match(/] (\d{1,3})%/) !== null;
}
