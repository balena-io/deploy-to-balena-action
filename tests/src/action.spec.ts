import * as core from '@actions/core';
import { expect } from 'chai';
import { stub } from 'sinon';

import * as balena from '../../src/balena-utils';
import * as github from '../../src/github-utils';
import * as buildContext from '../../src/build-context';
import * as action from '../../src/action';
import type { Inputs } from '../../src/types';

// Sample context
const context = {
	eventName: 'push',
	ref: 'refs/heads/main',
	sha: 'fba0317620597271695087c168c50d8c94975a29',
	payload: {
		repository: {
			owner: 'balena-io',
			name: 'a-repository',
			sha: 'fba0317620597271695087c168c50d8c94975a29',
			master_branch: 'main',
		},
	},
};

// Sample inputs
const inputs: Partial<Inputs> = {
	fleet: 'my-org/my-fleet',
	cache: true,
	source: '/src',
	layerCache: true,
	defaultBranch: '',
	multiDockerignore: true,
	debug: true,
	note: 'My useful note',
	dockerfile: '',
};

describe('src/action', () => {
	const pushStub = stub(balena, 'push');
	const assertConfinedStub = stub(buildContext, 'assertConfined');
	const createTagStub = stub(github, 'createTag');
	const releaseVersionStub = stub(balena, 'getReleaseVersion');
	const releaseByTagStub = stub(balena, 'getReleaseByTags');
	const setOutputStub = stub(core, 'setOutput');
	const errorLogStub = stub(core, 'error');

	beforeEach(() => {
		pushStub.resolves(123456); // Resolve a default releaseID
		assertConfinedStub.resolves(); // Build context is confined
		createTagStub.resolves(); // Resolve nothing
		releaseVersionStub.resolves('v0.5.6'); // Resolve a default version
		setOutputStub.returns(); // Returns nothing
		errorLogStub.returns(); // Returns nothing
	});

	afterEach(() => {
		pushStub.reset();
		assertConfinedStub.reset();
		createTagStub.reset();
		releaseVersionStub.reset();
		releaseByTagStub.reset();
		setOutputStub.reset();
		errorLogStub.reset();
	});

	after(() => {
		pushStub.restore();
		assertConfinedStub.restore();
		createTagStub.restore();
		releaseVersionStub.restore();
		releaseByTagStub.restore();
		setOutputStub.restore();
		errorLogStub.restore();
	});

	it('exits early on missing data', async () => {
		await expect(
			// @ts-expect-error: not assignable to parameter of type 'Context'
			action.run({ payload: {} }, inputs),
		).to.be.rejectedWith('Workflow payload was missing repository object');
	});

	it('errors on unknown workflow', async () => {
		await expect(
			action.run(
				// @ts-expect-error: not assignable to parameter of type 'Context'
				{ ...context, eventName: 'pull_request_review_comment' },
				inputs,
			),
		).to.be.rejectedWith(
			'Unsure how to proceed with event: pull_request_review_comment',
		);
	});

	it('checks the build context before pushing', async () => {
		// @ts-expect-error: not assignable to parameter of type 'Context'
		await action.run(context, inputs);
		expect(assertConfinedStub).to.have.been.calledOnce;
		expect(assertConfinedStub.firstCall.args[0]).to.equal('/src');
		expect(assertConfinedStub).to.have.been.calledBefore(pushStub);
	});

	it('does not push when the build context is not confined', async () => {
		assertConfinedStub.rejects(new Error('Refusing to build: link'));
		await expect(
			// @ts-expect-error: not assignable to parameter of type 'Context'
			action.run(context, inputs),
		).to.be.rejectedWith('Refusing to build: link');
		expect(pushStub).to.not.have.been.called;
	});

	it('set correct outputs', async () => {
		// @ts-expect-error: not assignable to parameter of type 'Context'
		await action.run(context, inputs);
		expect(setOutputStub).to.have.been.calledTwice;
		expect(setOutputStub.getCall(0)).to.have.been.calledWith(
			'version',
			'v0.5.6',
		);
		expect(setOutputStub.getCall(1)).to.have.been.calledWith(
			'release_id',
			123456,
		);
	});

	it('creates a tag', async () => {
		// @ts-expect-error: not assignable to parameter of type 'Context'
		await action.run(context, { ...inputs, createTag: true });
		expect(createTagStub).to.have.been.called;
		// Check that create tag value was passed
		expect(createTagStub.lastCall.args[1]).to.equal('v0.5.6');
	});

	it('passes correct build parameters to balena-utils', async () => {
		// @ts-expect-error: not assignable to parameter of type 'Context'
		await action.run(context, { ...inputs, layerCache: false });
		// Check that the right parameters were passed
		expect(pushStub.lastCall.firstArg).to.equal('my-org/my-fleet');
		expect(pushStub.lastCall.args[1]).to.equal('/src');
		expect(pushStub.lastCall.lastArg).to.deep.equal({
			draft: false,
			multiDockerignore: true,
			debug: true,
			note: 'My useful note',
			dockerfile: '',
			noCache: true,
			tags: {
				sha: 'fba0317620597271695087c168c50d8c94975a29',
			},
		});
	});

	it('exits if build command errors', async () => {
		pushStub.throws(new Error('Build process returned non-0 exit code'));
		// Check that the action throws the error from the push command
		await expect(action.run(context as any, inputs as any)).to.be.rejectedWith(
			'Build process returned non-0 exit code',
		);
		// Check that the action logs an error message
		expect(errorLogStub).to.have.been.calledWith(
			'Build process returned non-0 exit code',
		);
	});

	describe('PR workflow', () => {
		it('builds a draft release', async () => {
			const prContext = {
				eventName: 'pull_request',
				payload: {
					repository: {
						owner: 'balena-io',
						name: 'a-repository',
						sha: '123456',
						master_branch: 'main',
					},
					pull_request: {
						id: 4423422,
						// eslint-disable-next-line id-denylist
						number: 44,
						merged: false,
						head: {
							sha: 'fba0317620597271695087c168c50d8c94975a29',
						},
					},
				},
			};
			// @ts-expect-error: not assignable to parameter of type 'Context'
			await action.run(prContext, { ...inputs, createTag: true });
			// Check that the last arg (buildOptions) does not contain draft: true
			expect(pushStub.lastCall.lastArg).to.deep.equal({
				multiDockerignore: true,
				debug: true,
				note: 'My useful note',
				dockerfile: '',
				noCache: false,
				tags: {
					sha: 'fba0317620597271695087c168c50d8c94975a29',
					pullRequestId: 4423422,
				},
			});
			expect(createTagStub).to.have.not.been.called;
		});

		it('finalizes when a PR closes', async () => {
			const prContext = {
				eventName: 'pull_request',
				payload: {
					action: 'closed',
					repository: {
						owner: 'balena-io',
						name: 'a-repository',
						sha: '123456',
						master_branch: 'main',
					},
					pull_request: {
						id: 4423422,
						// eslint-disable-next-line id-denylist
						number: 44,
						merged: true,
						head: {
							sha: 'fba0317620597271695087c168c50d8c94975a29',
						},
					},
				},
			};
			const finalizeStub = stub(balena, 'finalize');
			// Stub a previously built release
			releaseByTagStub.resolves({
				id: 123456,
				isFinal: false,
			});
			// @ts-expect-error: not assignable to parameter of type 'Context'
			await action.run(prContext, { ...inputs, createTag: true });
			// Check that the release was finalized
			expect(finalizeStub).to.have.been.calledWith(123456);
			finalizeStub.restore();
			expect(createTagStub).to.have.been.called;
			// Check that create tag value was passed
			expect(createTagStub.lastCall.args[1]).to.equal('v0.5.6');
		});
	});

	describe('workflow_dispatch', () => {
		it('builds a finalized release', async () => {
			const dispatchContext = {
				eventName: 'workflow_dispatch',
				ref: 'refs/heads/main',
				sha: 'fba0317620597271695087c168c50d8c94975a29',
				payload: {
					repository: {
						owner: 'balena-io',
						name: 'a-repository',
						sha: 'fba0317620597271695087c168c50d8c94975a29',
						master_branch: 'main',
					},
				},
			};
			// @ts-expect-error: not assignable to parameter of type 'Context'
			await action.run(dispatchContext, { ...inputs, createTag: true });
			expect(pushStub.lastCall.lastArg).to.deep.equal({
				noCache: false,
				draft: false,
				multiDockerignore: true,
				debug: true,
				note: 'My useful note',
				dockerfile: '',
				tags: {
					sha: 'fba0317620597271695087c168c50d8c94975a29',
				},
			});
			expect(createTagStub).to.have.been.called;
			expect(createTagStub.lastCall.args[1]).to.equal('v0.5.6');
		});
	});

	describe('Main workflow', () => {
		it('builds a finalized release', async () => {
			// @ts-expect-error: not assignable to parameter of type 'Context'
			await action.run(context, { ...inputs, createTag: true });
			// Check that the last arg (buildOptions) does not contain draft: true
			expect(pushStub.lastCall.lastArg).to.deep.equal({
				noCache: false,
				draft: false,
				multiDockerignore: true,
				debug: true,
				note: 'My useful note',
				dockerfile: '',
				tags: {
					sha: 'fba0317620597271695087c168c50d8c94975a29',
				},
			});
			expect(createTagStub).to.have.been.called;
			// Check that create tag value was passed
			expect(createTagStub.lastCall.args[1]).to.equal('v0.5.6');
		});

		it('uses DEFAULT_BRANCH input', async () => {
			const customInputs: Partial<Inputs> = {
				...inputs,
				defaultBranch: 'target_branch_123',
			};
			await action.run(
				// @ts-expect-error: not assignable to parameter of type 'Context'
				{ ...context, ref: 'refs/heads/target_branch_123' },
				{ ...customInputs, createTag: true },
			);
			// Check that the last arg (buildOptions) does not contain draft: true
			expect(pushStub.lastCall.lastArg).to.deep.equal({
				noCache: false,
				multiDockerignore: true,
				debug: true,
				note: 'My useful note',
				dockerfile: '',
				draft: false,
				tags: {
					sha: 'fba0317620597271695087c168c50d8c94975a29',
				},
			});
			expect(createTagStub).to.have.been.called;
			// Check that create tag value was passed
			expect(createTagStub.lastCall.args[1]).to.equal('v0.5.6');
		});

		it('detects incorrect target branch', async () => {
			const customInputs: Partial<Inputs> = {
				...inputs,
				defaultBranch: 'branch123',
			};
			let e: Error | null = null;
			try {
				// @ts-expect-error: not assignable to parameter of type 'Context'
				await action.run(context, { ...customInputs, createTag: true });
			} catch (err: any) {
				e = err;
			}

			expect(e?.message).to.equal(
				'Push workflow only works with branch123 branch. Event tried pushing to: refs/heads/main',
			);
		});
	});
});
