import { resolve } from 'path';
import * as core from '@actions/core';
import { context } from '@actions/github';

import type { Inputs } from './types';
import * as action from './action';
import * as githubUtils from './github-utils';
import * as balenaUtils from './balena-utils';
import { getWorkspace } from './workspace';

// Absolute path of the repository. The process does not run from it (see
// entrypoint.sh), so the build source must be an absolute path.
const WORKSPACE = getWorkspace();

// Capture inputs
const inputs: Inputs = {
	balenaToken: core.getInput('balena_token', { required: true }),
	fleet: core.getInput('fleet', { required: true }),
	environment: core.getInput('environment', { required: false }),
	cache: core.getBooleanInput('cache', { required: false }),
	createTag:
		core.getBooleanInput('create_tag', { required: false }) ||
		core.getBooleanInput('create_ref', { required: false }),
	source: resolve(WORKSPACE, core.getInput('source', { required: false })),
	dockerfile: core.getInput('dockerfile', { required: false }),
	githubToken: core.getInput('github_token', { required: false }),
	layerCache: core.getBooleanInput('layer_cache', { required: false }),
	defaultBranch: core.getInput('default_branch', { required: false }),
	multiDockerignore: core.getBooleanInput('multi_dockerignore', {
		required: false,
	}),
	debug: core.getBooleanInput('debug', { required: false }),
	note: core.getInput('note', { required: false }),
};

void (async () => {
	try {
		// Initialize github client
		githubUtils.init(inputs.githubToken);
		// Initialize balena SDK
		await balenaUtils.init(inputs.environment, inputs.balenaToken);
		await action.run(context, inputs);
	} catch (e: any) {
		core.setFailed(e.message);
	}
})();
