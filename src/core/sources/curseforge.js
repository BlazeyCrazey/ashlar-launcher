import { getJson } from '../http.js';

const MINECRAFT = 432;
const CLASS = { mod: 6, modpack: 4471 };
const LOADER = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };
const FOLDER = { 6: 'mods', 12: 'resourcepacks', 6552: 'shaderpacks' };
const RELEASE = 1, REQUIRED = 3, SHA1 = 1;
const query = (params) => new URLSearchParams(params).toString();

/** The key is only ever sent to the CurseForge API, never to download servers. */
export function curseforge({ key, base = 'https://api.curseforge.com' }) {
  const call = async (path, body) => {
    try {
      return await getJson(`${base}/v1${path}`, {
        headers: { 'x-api-key': key, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      });
    } catch (e) {
      if (e.status === 401 || e.status === 403) throw Object.assign(new Error('CurseForge did not accept the API key.'), { status: e.status });
      throw e;
    }
  };
  const describe = (file, mod) => ({
    project: String(file.modId), id: String(file.id), title: mod?.name ?? file.displayName, version: file.displayName,
    folder: FOLDER[mod?.classId] ?? 'mods', name: file.fileName, size: file.fileLength,
    url: file.downloadUrl ?? null, // null: the author only allows downloads from the website
    sha1: file.hashes?.find((h) => h.algo === SHA1)?.value,
    page: mod?.links?.websiteUrl ? `${mod.links.websiteUrl}/download/${file.id}` : 'https://www.curseforge.com/minecraft',
    requires: (file.dependencies ?? []).filter((d) => d.relationType === REQUIRED).map((d) => ({ project: String(d.modId) })),
  });
  const mod = async (id) => (await call(`/mods/${Number(id)}`)).data;
  const filesFor = async (id, params) => (await call(`/mods/${Number(id)}/files?${query({ pageSize: 50, ...params })}`)).data;
  const newest = (files) => [...files].sort((a, b) => Date.parse(b.fileDate) - Date.parse(a.fileDate));
  const chunks = (list, size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

  return {
    check: () => call(`/games/${MINECRAFT}`),
    async search({ type, text = '', offset = 0, game, loader }) {
      const params = { gameId: MINECRAFT, classId: CLASS[type], searchFilter: text, sortField: 2, sortOrder: 'desc', pageSize: 20, index: offset };
      // Quilt runs Fabric mods, and most of its mods are listed that way.
      if (type === 'mod') Object.assign(params, { gameVersion: game, modLoaderType: LOADER[loader === 'quilt' ? 'fabric' : loader] });
      const { data, pagination } = await call(`/mods/search?${query(params)}`);
      return { total: Math.min(pagination.totalCount, 10_000), hits: data.map((m) => ({ id: String(m.id), title: m.name, description: m.summary, icon: m.logo?.thumbnailUrl, author: m.authors?.[0]?.name ?? 'unknown' })) };
    },
    async latest(instance, id) {
      const loaders = instance.loader === 'quilt' ? ['quilt', 'fabric'] : [instance.loader];
      for (const loader of loaders) {
        const files = newest(await filesFor(id, { gameVersion: instance.game, modLoaderType: LOADER[loader] }));
        const best = files.find((f) => f.releaseType === RELEASE) ?? files[0];
        if (best) return describe(best, await mod(id));
      }
      return null;
    },
    file: async (project, id) => describe((await call(`/mods/${Number(project)}/files/${Number(id)}`)).data, await mod(project)),
    async packVersions(id) {
      return newest(await filesFor(id, {})).map((f) => ({
        id: String(f.id), name: f.displayName, game: f.gameVersions.filter((v) => /^\d/.test(v)).join(', '), stable: f.releaseType === RELEASE,
        url: f.downloadUrl ?? null, sha1: f.hashes?.find((h) => h.algo === SHA1)?.value, size: f.fileLength,
      }));
    },
    /** Look up all files of a modpack at once: [{ projectID, fileID }]. */
    async files(entries) {
      const files = [], mods = [];
      for (const ids of chunks([...new Set(entries.map((e) => e.fileID))])) files.push(...(await call('/mods/files', { fileIds: ids })).data);
      for (const ids of chunks([...new Set(entries.map((e) => e.projectID))])) mods.push(...(await call('/mods', { modIds: ids })).data);
      const byId = new Map(files.map((f) => [f.id, f])), modById = new Map(mods.map((m) => [m.id, m]));
      return entries.map((e) => {
        const file = byId.get(e.fileID);
        if (!file) throw new Error(`CurseForge no longer has file ${e.fileID}, which this modpack needs.`);
        return describe(file, modById.get(e.projectID));
      });
    },
  };
}
