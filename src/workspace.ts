/**
 * Absolute path of the checked-out repository.
 *
 * The container entrypoint moves the process out of the workspace so the
 * balena CLI and SDK never load a `balenarc.yml` from untrusted repository
 * content. Anything that needs the repository must therefore use this path
 * explicitly rather than relying on the current working directory.
 */
export function getWorkspace(): string {
	return process.env.GITHUB_WORKSPACE || process.cwd();
}
