// 팀 공유 (Supabase). client와 사진 저장소를 받아 쓰므로 따로 시험할 수 있다.
(function (root) {
  const BUCKET = 'facility-photos';
  const check = ({ data, error }) => { if (error) throw error; return data; };

  async function pull(client) {
    return check(await client.from('dataset').select('rows, history, version').eq('id', 1).maybeSingle());
  }

  // 내가 마지막으로 받은 버전일 때만 덮어쓴다. 그 사이 누가 올렸으면 null.
  async function push(client, { rows, history }, baseVersion) {
    const version = (baseVersion || 0) + 1;
    if (!baseVersion) {
      const { error } = await client.from('dataset').insert({ id: 1, rows, history, version });
      if (error && error.code === '23505') return null;
      if (error) throw error;
      return version;
    }
    const updated = check(await client.from('dataset')
      .update({ rows, history, version }).eq('id', 1).eq('version', baseVersion).select('version'));
    return updated.length ? version : null;
  }

  // 팀에만 있는 사진은 받고, 팀에서 지운 사진은 지운다. upload일 때만 내 새 사진을 올린다.
  async function syncPhotos(client, store, { upload = false } = {}) {
    const bucket = client.storage.from(BUCKET);
    const local = await store.all();
    for (const photo of local.filter((p) => upload && !p.synced)) {
      const { error } = await bucket.upload(`${photo.id}.jpg`, photo.blob, { contentType: 'image/jpeg' });
      // 지난번에 파일만 올라가고 끝났으면 이미 있다고 나온다
      if (error && String(error.statusCode) !== '409') throw error;
      const { error: rowError } = await client.from('photos')
        .insert({ id: photo.id, facility: photo.facility, added_at: photo.addedAt });
      if (rowError && rowError.code !== '23505') throw rowError;
      await store.put({ ...photo, synced: true });
    }

    // 한 번에 1000건까지만 오므로 나눠 받는다
    const remote = [];
    for (let from = 0; ; from += 1000) {
      const page = check(await client.from('photos')
        .select('id, facility, added_at').order('id').range(from, from + 999));
      remote.push(...page);
      if (page.length < 1000) break;
    }

    const remoteIds = new Set(remote.map((p) => p.id));
    for (const photo of local) {
      if (photo.synced && !remoteIds.has(photo.id)) await store.remove(photo.id);
    }
    const localIds = new Set(local.map((p) => p.id));
    for (const row of remote.filter((p) => !localIds.has(p.id))) {
      const blob = check(await bucket.download(`${row.id}.jpg`));
      await store.put({ id: row.id, facility: row.facility, blob, addedAt: row.added_at, synced: true });
    }
  }

  async function removePhoto(client, id) {
    check(await client.from('photos').delete().eq('id', id));
    check(await client.storage.from(BUCKET).remove([`${id}.jpg`]));
  }

  const api = { pull, push, syncPhotos, removePhoto };
  if (typeof module !== 'undefined') module.exports = api;
  else root.Sync = api;
})(this);
