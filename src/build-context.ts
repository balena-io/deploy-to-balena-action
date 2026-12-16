import { promises as fs } from 'fs';
import { isAbsolute, join, relative, sep } from 'path';

function isWithin(target: string, root: string): boolean {
	const rel = relative(root, target);
	return (
		rel === '' ||
		(rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
	);
}

async function resolveLink(linkPath: string, root: string): Promise<string> {
	try {
		return await fs.realpath(linkPath);
	} catch (e: any) {
		if (!['ENOENT', 'ENOTDIR', 'ELOOP'].includes(e.code)) {
			throw e;
		}
		// A link that does not resolve now could resolve somewhere else by the
		// time the CLI reads it (for example through /proc), and its text can't
		// be checked lexically because other links in the tree change what `..`
		// means. Such links have no use in a build context, so refuse them.
		throw new Error(
			`Refusing to build: ${relative(root, linkPath)} is a link that does not resolve (${e.code}).`,
		);
	}
}

async function walk(dir: string, root: string): Promise<void> {
	for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
		const entryPath = join(dir, entry.name);
		if (entry.isSymbolicLink()) {
			const target = await resolveLink(entryPath, root);
			if (!isWithin(target, root)) {
				throw new Error(
					`Refusing to build: ${relative(root, entryPath)} is a link to ${target}, which is outside the build source directory.`,
				);
			}
			// Do not descend: a link that stays inside the root points at content
			// that this walk reaches through its real path anyway.
		} else if (entry.isDirectory()) {
			await walk(entryPath, root);
		}
	}
}

/**
 * Ensures nothing the balena CLI uploads as the build context can resolve to
 * a file outside of it.
 *
 * The CLI follows links when packing the build context, so a link in an
 * untrusted tree (for example a pull request) could otherwise upload the
 * action's credentials or any other file in the container to the builder.
 * The whole tree is checked, whatever .dockerignore says, because
 * .dockerignore content is itself controlled by the tree.
 */
export async function assertConfined(
	source: string,
	workspace: string,
): Promise<void> {
	const realWorkspace = await fs.realpath(workspace);
	const realSource = await fs.realpath(source);
	if (!isWithin(realSource, realWorkspace)) {
		throw new Error(
			`Refusing to build: source ${source} resolves to ${realSource}, which is outside the workspace ${realWorkspace}.`,
		);
	}
	await walk(realSource, realSource);
}
