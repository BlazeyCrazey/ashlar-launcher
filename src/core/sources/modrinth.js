import { getJson } from '../http.js';

const query = (params) => new URLSearchParams(params).toString();
// Quilt runs Fabric mods too.
const loadersFor = (loader) => (loader === 'quilt' ? ['quilt', 'fabric'] : [loader]);

export function modrinth({ base = 'https://api.modrinth.com/v2' } = {}) {
  const project = (id) => getJson(`${base}/project/${encodeURIComponent(id)}`);
  const describe = async (version) => {
    const file = version.files.find((f) => f.primary) ?? version.files[0];
    const info = await project(version.project_id);
    return {
      project: version.project_id, id: version.id, title: info.title, version: version.version_number, folder: 'mods',
      name: file.filename, url: file.url, sha1: file.hashes.sha1, sha512: file.hashes.sha512, size: file.size,
      requires: version.dependencies.filter((d) => d.dependency_type === 'required').map((d) => ({ project: d.project_id, id: d.version_id })),
    };
  };
  return {
    async search({ type, text = '', offset = 0, game, loader }) {
      const facets = [[`project_type:${type}`]];
      if (type === 'mod') facets.push([`versions:${game}`], loadersFor(loader).map((l) => `categories:${l}`), ['client_side:required', 'client_side:optional']);
      const result = await getJson(`${base}/search?${query({ query: text, limit: 20, offset, index: text ? 'relevance' : 'downloads', facets: JSON.stringify(facets) })}`);
      return { total: result.total_hits, hits: result.hits.map((h) => ({ id: h.project_id, title: h.title, description: h.description, icon: h.icon_url, author: h.author })) };
    },
    /** Newest file of a mod for this instance, or null. */
    async latest(instance, id) {
      const list = await getJson(`${base}/project/${encodeURIComponent(id)}/version?${query({ loaders: JSON.stringify(loadersFor(instance.loader)), game_versions: JSON.stringify([instance.game]) })}`);
      const best = list.find((v) => v.version_type === 'release') ?? list[0];
      return best ? describe(best) : null;
    },
    file: async (_project, id) => describe(await getJson(`${base}/version/${encodeURIComponent(id)}`)),
    async packVersions(id) {
      const list = await getJson(`${base}/project/${encodeURIComponent(id)}/version`);
      return list.map((v) => {
        const file = v.files.find((f) => f.primary) ?? v.files[0];
        return { id: v.id, name: v.version_number, game: v.game_versions.join(', '), stable: v.version_type === 'release', url: file.url, sha1: file.hashes.sha1, size: file.size };
      });
    },
    async titles(ids) {
      if (!ids.length) return {};
      const list = await getJson(`${base}/projects?${query({ ids: JSON.stringify(ids) })}`);
      return Object.fromEntries(list.map((p) => [p.id, p.title]));
    },
  };
}
