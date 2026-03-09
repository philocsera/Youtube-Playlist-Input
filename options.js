// 옵션 페이지: Google 로그인 → 내 플레이리스트 나열 → 기본값 저장
// background.js를 import 하지 않습니다(별도 컨텍스트).

const refreshBtn = document.getElementById('refresh');
const saveBtn = document.getElementById('save');
const selectEl = document.getElementById('playlistSelect');
const statusEl = document.getElementById('status');

let accessToken = null;
const API_BASE = 'https://www.googleapis.com/youtube/v3';

// ====== OAuth (옵션 페이지 독립 실행) ======
let tokenExpiry = 0;

async function ensureAuth() {
  const now = Date.now();

  // 1) 메모리 캐시 확인
  if (accessToken && now < tokenExpiry - 5000) return;

  // 2) 스토리지 캐시 확인 (background.js와 공유)
  const stored = await chrome.storage.local.get(['accessToken', 'tokenExpiry']);
  if (stored.accessToken && now < (stored.tokenExpiry || 0) - 5000) {
    accessToken = stored.accessToken;
    tokenExpiry = stored.tokenExpiry;
    return;
  }

  // 3) 새 토큰 발급: silent 시도 → 실패 시 interactive
  const redirectUrl = chrome.identity.getRedirectURL();
  const { oauth2 } = chrome.runtime.getManifest();
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', oauth2.client_id);
  authUrl.searchParams.set('response_type', 'token');
  authUrl.searchParams.set('redirect_uri', redirectUrl);
  authUrl.searchParams.set('scope', oauth2.scopes.join(' '));

  // prompt: 'consent' 제거 → 이미 동의한 경우 UI 없이 즉시 토큰 반환
  const respUrl = await chrome.identity.launchWebAuthFlow({ url: authUrl.toString(), interactive: true });

  const hash = new URL(respUrl).hash.substring(1);
  const params = new URLSearchParams(hash);
  accessToken = params.get('access_token');
  const expiresInSec = Number(params.get('expires_in') || '3600');
  tokenExpiry = Date.now() + expiresInSec * 1000;
  if (!accessToken) throw new Error('OAuth 실패');

  await chrome.storage.local.set({ accessToken, tokenExpiry });
}

async function invalidateAndReauth() {
  accessToken = null; tokenExpiry = 0;
  await chrome.storage.local.remove(['accessToken', 'tokenExpiry']);
  await ensureAuth();
}

// ====== 플레이리스트 목록 불러오기 ======
async function fetchMyPlaylists(pageToken, isRetry = false) {
  await ensureAuth();
  const url = new URL(`${API_BASE}/playlists`);
  url.searchParams.set('part', 'snippet,contentDetails');
  url.searchParams.set('mine', 'true');
  if (pageToken) url.searchParams.set('pageToken', pageToken);

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });

  if (res.status === 401 && !isRetry) {
    // 캐시된 토큰이 만료된 경우 무효화 후 1회 재시도
    await invalidateAndReauth();
    return fetchMyPlaylists(pageToken, true);
  }

  if (!res.ok) throw new Error('플레이리스트 불러오기 실패');
  return res.json();
}

// ====== UI 로직 ======
async function loadSaved() {
  const { defaultPlaylistId } = await chrome.storage.sync.get('defaultPlaylistId');
  if (defaultPlaylistId) {
    statusEl.textContent = `현재 기본값: ${defaultPlaylistId}`;
  } else {
    statusEl.textContent = '기본 플레이리스트가 설정되지 않았습니다.';
  }
}

refreshBtn.addEventListener('click', async () => {
  selectEl.innerHTML = '';
  statusEl.textContent = '불러오는 중...';
  try {
    let pageToken;
    let count = 0;
    do {
      const data = await fetchMyPlaylists(pageToken);
      (data.items || []).forEach(pl => {
        const opt = document.createElement('option');
        opt.value = pl.id;
        opt.textContent = `${pl.snippet.title} (${pl.contentDetails.itemCount})`;
        selectEl.appendChild(opt);
        count++;
      });
      pageToken = data.nextPageToken;
    } while (pageToken);

    statusEl.textContent = count
      ? `총 ${count}개 불러왔어요. 하나 선택 후 "저장"을 눌러주세요.`
      : '플레이리스트가 없습니다. 유튜브에서 먼저 하나 만들어 주세요.';
  } catch (e) {
    console.error(e);
    statusEl.textContent = '불러오기 실패: ' + (e?.message || '알 수 없는 오류');
  }
});

saveBtn.addEventListener('click', async () => {
  const val = selectEl.value;
  if (!val) {
    statusEl.textContent = '플레이리스트를 선택해 주세요.';
    return;
  }
  await chrome.storage.sync.set({ defaultPlaylistId: val });
  statusEl.textContent = '저장되었습니다. 이제 우클릭 메뉴로 바로 추가할 수 있어요.';
});

loadSaved();
