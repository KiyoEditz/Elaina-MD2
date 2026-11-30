import fs from 'fs';
import path from 'path';
import cp from 'child_process';
import { promisify } from 'util';

const exec = promisify(cp.exec).bind(cp);

/**
 * Membuat backup file SQLite database secara aman (online WAL-checkpointed)
 * @param {object} sqliteInstance instance better-sqlite3
 * @returns {Promise<{ path: string, filename: string, size: number }>}
 */
export async function createDatabaseBackup(sqliteInstance) {
	const tmpDir = path.resolve('./tmp');
	if (!fs.existsSync(tmpDir)) {
		fs.mkdirSync(tmpDir, { recursive: true });
	}

	const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
	const backupFileName = `database_backup_${timestamp}.db`;
	const backupFilePath = path.join(tmpDir, backupFileName);

	if (sqliteInstance && typeof sqliteInstance.backup === 'function') {
		await sqliteInstance.backup(backupFilePath);
	} else {
		const sourcePath = fs.existsSync('./data/database.db')
			? './data/database.db'
			: fs.existsSync('./database.json')
				? './database.json'
				: null;

		if (!sourcePath) {
			throw new Error('File database tidak ditemukan untuk di-backup');
		}
		fs.copyFileSync(sourcePath, backupFilePath);
	}

	const stats = fs.statSync(backupFilePath);
	return {
		path: backupFilePath,
		filename: backupFileName,
		size: stats.size,
	};
}

/**
 * Membuat file zip dari script bot (mengabaikan node_modules, .git, tmp, dll)
 * @param {string} customFileName nama file zip output (opsional)
 * @returns {Promise<{ path: string, filename: string, size: number }>}
 */
export async function createScriptBackup(customFileName) {
	const tmpDir = path.resolve('./tmp');
	if (!fs.existsSync(tmpDir)) {
		fs.mkdirSync(tmpDir, { recursive: true });
	}

	const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
	const zipFileName = customFileName || `BackupScript_${timestamp}.zip`;
	const zipFilePath = path.join(tmpDir, zipFileName);

	try {
		const { default: archiver } = await import('archiver');
		return await new Promise((resolve, reject) => {
			const output = fs.createWriteStream(zipFilePath);
			const archive = archiver('zip', { zlib: { level: 9 } });

			output.on('close', () => {
				const stats = fs.statSync(zipFilePath);
				resolve({ path: zipFilePath, filename: zipFileName, size: stats.size });
			});

			archive.on('error', (err) => {
				if (fs.existsSync(zipFilePath)) {
					try {
						fs.unlinkSync(zipFilePath);
					} catch {}
				}
				reject(err);
			});

			archive.pipe(output);
			archive.glob('**/*', {
				cwd: path.resolve('.'),
				ignore: ['node_modules/**', '.git/**', '.vs/**', '.vscode/**', 'tmp/**', 'sessions/**', '*.zip', '*.tar.gz', '*.log', '.npm/**'],
				dot: true,
			});
			archive.finalize();
		});
	} catch {
		const cmd =
			process.platform === 'win32'
				? `tar -a -c -f "${zipFilePath}" --exclude="node_modules" --exclude=".git" --exclude="tmp" --exclude="sessions" *`
				: `zip -r "${zipFilePath}" * -x "node_modules/*" ".git/*" "tmp/*" "sessions/*"`;
		await exec(cmd);
		if (!fs.existsSync(zipFilePath)) {
			throw new Error('File backup gagal dibuat.');
		}
		const stats = fs.statSync(zipFilePath);
		return { path: zipFilePath, filename: zipFileName, size: stats.size };
	}
}

export default {
	createDatabaseBackup,
	createScriptBackup,
};
