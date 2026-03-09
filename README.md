# Add YouTube Video to Playlist (Right-Click)

## 기능
- 링크/선택 텍스트/현재 탭의 유튜브 URL에서 `videoId` 추출
- 우클릭 메뉴로 즉시 내가 지정한 플레이리스트에 추가
- 최초 1회 옵션 페이지에서 기본 플레이리스트 선택

## 중요한 점
- **Watch Later(WL)에는 API로 추가 불가**입니다. 유튜브가 막아둠. (공식 문서 및 변경 이력 참고)

## 준비
1. Google Cloud에서 프로젝트 생성 → YouTube Data API v3 사용 설정  
2. OAuth 클라이언트 생성 → **리디렉트 URI**를 `https://<EXTENSION_ID>.chromiumapp.org/` 로 등록  
3. `manifest.json`의 `oauth2.client_id`에 복사  
4. 크롬에서 `chrome://extensions` → 개발자 모드 → `압축해제된 확장 프로그램을 로드` → 이 폴더 선택  
5. 옵션 페이지에서 "내 플레이리스트 불러오기" → 하나 선택 후 저장

## 권한/스코프
- `identity`, `storage`, `contextMenus`
- Scopes: `youtube`, `youtube.force-ssl` (사용자 소유 플레이리스트에 삽입)
