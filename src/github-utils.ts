import * as github from '@actions/github';
import * as core from '@actions/core';

import type { RepoContext } from './types';

let octokit: ReturnType<typeof github.getOctokit> | null = null;

export function init(token: string) {
	octokit = github.getOctokit(token);
}

// https://docs.github.com/en/rest/reference/git#create-a-reference
export async function createTag(
	context: RepoContext,
	tag: string,
): Promise<string> {
	if (!octokit) {
		throw new Error('Octokit has not been initialized');
	}

	core.info(`Creating refs/tags/${tag}`);

	const response = await octokit.rest.git.createRef({
		owner: context.owner,
		repo: context.name,
		ref: `refs/tags/${tag}`,
		sha: context.sha,
	});

	return response.data.url;
}
