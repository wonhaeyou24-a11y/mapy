// 현장사진 저장소 (브라우저 IndexedDB). 가상 자료의 사진은 메모리에만 둔다.
(function (root) {
  const MAX_SIDE = 1600;
  const memory = new Map();
  let opening = null;

  function open() {
    if (!opening) {
      opening = new Promise((resolve, reject) => {
        const request = indexedDB.open('facility-map', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('photos', { keyPath: 'id' });
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    return opening;
  }

  async function run(mode, action) {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('photos', mode);
      const request = action(tx.objectStore('photos'));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  }

  // 긴 변을 1600px로 줄여 JPEG로 저장한다. 다시 그리므로 촬영 위치 등 EXIF 정보는 남지 않는다.
  async function shrink(file) {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return new Promise((resolve, reject) => canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('사진 변환 실패'))), 'image/jpeg', 0.82));
  }

  const all = () => run('readonly', (store) => store.getAll());
  const put = (photo) => run('readwrite', (store) => store.put(photo));
  const remove = (id) => run('readwrite', (store) => store.delete(id));

  async function list(facility, temporary) {
    const photos = temporary ? [...memory.values()] : await all();
    return photos.filter((p) => p.facility === facility)
      .sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  }

  async function add(facility, file, temporary) {
    const photo = { id: crypto.randomUUID(), facility, blob: await shrink(file),
      addedAt: new Date().toISOString(), synced: false };
    if (temporary) memory.set(photo.id, photo); else await put(photo);
  }

  root.Photos = {
    list, add, all, put, remove,
    every: async (temporary) => (temporary ? [...memory.values()] : all()),
    removeTemporary: (id) => memory.delete(id),
    // match(facility)가 참인 사진을 고치거나(change가 새 이름) 지운다(change 없음)
    async update(match, change, temporary) {
      const photos = temporary ? [...memory.values()] : await all();
      for (const photo of photos.filter((p) => match(p.facility))) {
        if (!change) {
          if (temporary) memory.delete(photo.id); else await remove(photo.id);
        } else if (temporary) memory.set(photo.id, { ...photo, facility: change });
        else await put({ ...photo, facility: change });
      }
    },
  };
})(this);
