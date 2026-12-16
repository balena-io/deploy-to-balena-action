import { expect } from 'chai';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { assertConfined } from '../../src/build-context';

describe('src/build-context', () => {
	let base: string;
	let workspace: string;
	let source: string;
	let outside: string;

	beforeEach(async () => {
		base = await fs.mkdtemp(join(tmpdir(), 'build-context-'));
		workspace = join(base, 'workspace');
		source = join(workspace, 'app');
		outside = join(base, 'outside');
		await fs.mkdir(join(source, 'nested', 'deeper'), { recursive: true });
		await fs.mkdir(outside);
		await fs.writeFile(join(source, 'Dockerfile'), 'FROM busybox\n');
		await fs.writeFile(join(source, 'nested', 'file.txt'), 'inside');
		await fs.writeFile(join(workspace, 'sibling.txt'), 'in workspace only');
		await fs.writeFile(join(outside, 'token'), 'secret');
	});

	afterEach(async () => {
		await fs.rm(base, { recursive: true, force: true });
	});

	it('accepts a tree without links', async () => {
		await expect(assertConfined(source, workspace)).to.eventually.be.fulfilled;
	});

	it('accepts links that stay inside the source', async () => {
		await fs.symlink('nested/file.txt', join(source, 'relative-link'));
		await fs.symlink(join(source, 'nested'), join(source, 'dir-link'));
		await fs.symlink('../file.txt', join(source, 'nested', 'deeper', 'up'));
		await fs.symlink('.', join(source, 'self'));
		await expect(assertConfined(source, workspace)).to.eventually.be.fulfilled;
	});

	it('refuses a dangling link even when its text points inside', async () => {
		await fs.symlink('missing-inside', join(source, 'dangling'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('dangling is a link that does not resolve');
	});

	it('refuses a dangling link that escapes through a self link', async () => {
		// Lexically b/b/../../x is inside, but the kernel resolves b to the root
		// first, so each .. climbs above it
		await fs.symlink('.', join(source, 'b'));
		await fs.symlink('b/b/../../not-yet', join(source, 'a'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('a is a link that does not resolve');
	});

	it('refuses a link loop', async () => {
		await fs.symlink('loop2', join(source, 'loop1'));
		await fs.symlink('loop1', join(source, 'loop2'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('does not resolve');
	});

	it('refuses an absolute file link to outside', async () => {
		await fs.symlink(join(outside, 'token'), join(source, 'token'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('Refusing to build: token is a link to');
	});

	it('refuses a relative link to outside', async () => {
		await fs.symlink('../../../outside/token', join(source, 'nested', 'token'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('outside the build source directory');
	});

	it('refuses a link to the workspace outside the source', async () => {
		await fs.symlink('../sibling.txt', join(source, 'sibling'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('outside the build source directory');
	});

	it('refuses a directory link to outside', async () => {
		await fs.symlink(outside, join(source, 'nested', 'deeper', 'out'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('outside the build source directory');
	});

	it('refuses a link to procfs', async () => {
		await fs.symlink('/proc/self/environ', join(source, 'environ'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('outside the build source directory');
	});

	it('refuses a link chained through another link', async () => {
		await fs.symlink(outside, join(source, 'out'));
		await fs.symlink('out/token', join(source, 'chained'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('outside the build source directory');
	});

	it('refuses a dangling link that points outside', async () => {
		await fs.symlink(join(outside, 'not-yet'), join(source, 'later'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('later is a link that does not resolve');
	});

	it('checks links in ignored paths such as .git', async () => {
		await fs.mkdir(join(source, '.git'));
		await fs.symlink(join(outside, 'token'), join(source, '.git', 'config'));
		await expect(
			assertConfined(source, workspace),
		).to.eventually.be.rejectedWith('outside the build source directory');
	});

	it('refuses a source that is a link to outside the workspace', async () => {
		await fs.symlink(outside, join(workspace, 'linked-app'));
		await expect(
			assertConfined(join(workspace, 'linked-app'), workspace),
		).to.eventually.be.rejectedWith('outside the workspace');
	});

	it('refuses a source path that leaves the workspace', async () => {
		await expect(
			assertConfined(join(workspace, '..', 'outside'), workspace),
		).to.eventually.be.rejectedWith('outside the workspace');
	});
});
