import { expect } from 'chai';
import { stub } from 'sinon';
import * as github from '@actions/github';

import * as githubUtils from '../../src/github-utils';

describe('src/github-utils', () => {
	const getOctokitStub = stub(github, 'getOctokit');

	afterEach(() => {
		getOctokitStub.reset();
	});

	after(() => {
		getOctokitStub.restore();
	});

	describe('createTag', () => {
		const createRefStub = stub();
		before(() => {
			getOctokitStub.returns({
				rest: {
					git: {
						// @ts-expect-error: 'SinonStub<any[], any>' is missing properties from git.createRef
						createRef: createRefStub,
					},
				},
			});
			githubUtils.init('123'); // initilize module so interal client uses requestStub
		});

		afterEach(() => {
			createRefStub.reset();
		});

		it('passes correct parameters', async () => {
			createRefStub.resolves({
				data: {
					url: '',
				},
			});
			await githubUtils.createTag(
				{
					owner: 'balena-io',
					name: 'deploy-to-balena-action',
					sha: 'b1304df8fcfc2836b7224e94fe1348f3c48f5138',
					pullRequest: null,
				},
				'v0.5.6',
			);
			// Check that stub was passed correct value
			expect(createRefStub).to.have.been.calledWith({
				owner: 'balena-io',
				repo: 'deploy-to-balena-action',
				ref: 'refs/tags/v0.5.6',
				sha: 'b1304df8fcfc2836b7224e94fe1348f3c48f5138',
			});
		});
		it('returns tagged url', async () => {
			createRefStub.resolves({
				data: {
					url: 'https://github.com/balena-io/deploy-to-balena-action/releases/tag/v0.5.6',
				},
			});
			await expect(
				githubUtils.createTag(
					{
						owner: 'balena-io',
						name: 'deploy-to-balena-action',
						sha: 'b1304df8fcfc2836b7224e94fe1348f3c48f5138',
						pullRequest: null,
					},
					'v0.5.6',
				),
			).to.eventually.equal(
				'https://github.com/balena-io/deploy-to-balena-action/releases/tag/v0.5.6',
			);
		});
	});
});
