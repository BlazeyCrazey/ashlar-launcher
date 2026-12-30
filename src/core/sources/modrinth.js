import { getJson } from '../http.js';

const query = (params) => new URLSearchParams(params).toString();
const TYPE = { mods: 'mod', resourcepacks: 'resourcepack', shaderpacks: 'shader', modpacks: 'modpack' };
// Quilt runs Fabric mods too.
const loadersFor = (loader) => (loader === 'quilt' ? ['quilt', 'fabric'] : [loader]);

export function modrinth({ base = 'https://api.modrinth.com/v2' } = {}) {
  const project = (id) => getJson(`${base}/project/${encodeURIComponent(id)}`);
  const main = (version) => version.files.find((f) => f.primary) ?? version.files[0];
  const describe = async (version, folder = 'mods') => {
    const file = main(version);
    const info = await project(version.project_id);
    return {
      project: version.project_id, id: version.id, title: info.title, version: version.version_number, folder,
      name: file.filename, url: file.url, sha1: file.hashes.sha1, sha512: file.hashes.sha512, size: file.size,
      requires: folder === 'mods' ? version.dependencies.filter((d) => d.dependency_type === 'required').map((d) => ({ project: d.project_id, id: d.version_id })) : [],
    };
  };
  /** Files that fit the instance, newest first. Only mods depend on the loader. */
  const fitting = async (instance, id, kind) => {
    const params = { game_versions: JSON.stringify([instance.game]), ...(kind === 'mods' && { loaders: JSON.stringify(loadersFor(instance.loader)) }) };
    const list = await getJson(`${base}/project/${encodeURIComponent(id)}/version?${query(params)}`);
    return list.sort((a, b) => Date.parse(b.date_published) - Date.parse(a.date_published));
  };
  const best = (list) => list.find((v) => v.version_type === 'release') ?? list[0];
  return {
    async search({ kind, text = '', offset = 0, game, loader }) {
      const facets = [[`project_type:${TYPE[kind]}`]];
      if (game) facets.push([`versions:${game}`]);
      if (kind === 'mods') facets.push(loadersFor(loader).map((l) => `categories:${l}`), ['client_side:required', 'client_side:optional']);
      const result = await getJson(`${base}/search?${query({ query: text, limit: 20, offset, index: text ? 'relevance' : 'downloads', facets: JSON.stringify(facets) })}`);
      return { total: result.total_hits, hits: result.hits.map((h) => ({ id: h.project_id, title: h.title, description: h.description, icon: h.icon_url, author: h.author, downloads: h.downloads })) };
    },
    async latest(instance, id, kind = 'mods') {
      const version = best(await fitting(instance, id, kind));
      return version ? describe(version, kind) : null;
    },
    /** A newer file than the installed one, or null. A file that is not in the list is left alone. */
    async newer(instance, id, fileName, kind) {
      const list = await fitting(instance, id, kind), next = best(list);
      const mine = list.findIndex((v) => v.files.some((f) => f.filename === fileName));
      return mine > list.indexOf(next) ? { version: next.version_number } : null;
    },
    file: async (_project, id) => describe(await getJson(`${base}/version/${encodeURIComponent(id)}`)),
    async packVersions(id) {
      const list = await getJson(`${base}/project/${encodeURIComponent(id)}/version`);
      return list.map((v) => {
        const file = main(v);
        return { id: v.id, name: v.version_number, game: v.game_versions.join(', '), stable: v.version_type === 'release', url: file.url, sha1: file.hashes.sha1, size: file.size };
      });
    },
    async titles(ids) {
      if (!ids.length) return {};
      const list = await getJson(`${base}/projects?${query({ ids: JSON.stringify(ids) })}`);
      return Object.fromEntries(list.map((p) => [p.id, p.title]));
    },
    /** Which of these files Modrinth hosts: { sha1: file }. Used for exporting. */
    async byHash(hashes) {
      if (!hashes.length) return {};
      const found = await getJson(`${base}/version_files`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hashes, algorithm: 'sha1' }) });
      return Object.fromEntries(Object.entries(found).map(([hash, v]) => [hash, v.files.find((f) => f.hashes.sha1 === hash)]).filter(([, f]) => f));
    },
  };
}
