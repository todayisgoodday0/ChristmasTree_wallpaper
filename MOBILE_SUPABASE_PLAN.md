# 모바일 실시간 크리스마스 월페이퍼 구축 계획

## 프로젝트 목표

- 10명 정도가 하나의 크리스마스 월페이퍼 방에 접속
- 모바일과 데스크톱에서 같은 월페이퍼 상태 공유
- 마법 서신, 장식, 피날레와 반응 실시간 동기화
- Vercel 배포와 Supabase Realtime/PostgreSQL 활용
- 모든 화면을 프레임 단위로 전송하지 않고 상태와 이벤트 중심으로 동기화

## 현재 구현 상태

기준 파일:

- `index.html`

이미 준비된 기능:

- 모바일 전용 컨트롤 배치와 가로 모드 대응
- 노치 영역과 동적 화면 높이 대응
- `100dvh`, `safe-area-inset-*` 사용
- 배경화면 전환
- 배경음과 효과음
- 터치 드래그와 마법 서신 위치 조정
- 두 손가락 확대 축소
- DPR 기반 Canvas 크기 조정
- 페이지 비활성화 시 오디오 일시 정지
- 모션 축소 설정 반영
- 서신 로컬 저장 및 압축 링크 공유
- 엽서 캔버스 이미지 저장

주요 위치:

- 모바일 CSS: HTML 180번째 줄 부근
- 기본 화면과 컨트롤: HTML 240번째 줄 부근
- 서신 저장과 압축: HTML 695번째 줄 부근
- DPR 및 Canvas resize: HTML 1041번째 줄 부근
- 터치 이벤트: HTML 2416번째 줄 부근
- 가려진 페이지 처리: HTML 5257번째 줄 부근

## 모바일 즉시 최적화

### 터치 컨트롤

- 세로 모드 컨트롤 최소 크기: `44 x 44px`
- 가로 모드 컨트롤 최소 크기: `40 x 40px`
- 시각 아이콘과 실제 터치 영역 분리
- 노치 및 홈 인디케이터 영역과 겹치지 않도록 검증
- 작은 화면에서 덜 자주 사용하는 컨트롤을 메뉴 안으로 이동

### Canvas 및 렌더링

- 일반 모바일 DPR 상한: `1.25~1.5`
- 고사양 기기 DPR 상한: 최대 `1.75`
- 엽서 저장은 별도 캔버스 또는 저장 전용 해상도로 처리
- 눈 입자 수와 불꽃 수를 기기 성능 등급에 따라 조정
- 모바일에서 기본 프레임 제한을 60 FPS로 설정
- 저전력 모드 또는 저사양 기기에서는 30~45 FPS로 제한
- 모달과 드래그 중에는 장식 및 입자 효과 축소
- 화면 주사율이 120Hz인 기기에서도 불필요한 프레임 렌더링 방지

권장 성능 등급:

| 등급 | DPR | FPS | 입자 처리 |
|---|---:|---:|---|
| 고사양 | 1.5~1.75 | 60 | 전체 효과 |
| 일반 모바일 | 1.25~1.5 | 60 | 눈 입자 70~100% |
| 저전력 모드 | 1.0 | 30 | 입자 최소화 |

### 애니메이션 루프

- `document.hidden`이면 렌더링 루프와 애니메이션 타이머 중지
- 복귀 시 현재 시각 기준으로 카운트다운 재계산
- 복귀 시 피날레 시작 시각과 종료 시각 재동기화
- 오디오 컨텍스트 일시 정지와 루프 중지를 분리
- 모달이 열리면 배경 렌더링 부담 감소

### 터치 이벤트

- 마우스와 터치 분리 처리 대신 Pointer Events로 통합
- Canvas 드래그에 `setPointerCapture()` 적용
- 한 손가락 드래그와 두 손가락 확대 축소 분리
- Canvas 영역에만 터치 기본 동작 제한
- 모달에서는 Canvas 드래그 차단
- 짧은 탭과 길게 누름의 충돌 방지
- 사운드와 피날레는 사용자 터치 이후에만 초기화

### PWA

- manifest 추가
- 앱 아이콘 추가
- 시작 화면 설정
- Service Worker 또는 캐시 우선 오프라인 화면 추가
- 네트워크 복구 후 방 상태 재동기화
- 홈 화면 추가 안내는 첫 접속 시 과하게 노출하지 않기

## 현재 기능 분리 대상

권장 구조:

```text
src/
├─ main.tsx
├─ app/
│  ├─ room.ts
│  ├─ realtime.ts
│  ├─ presence.ts
│  └─ scene-state.ts
├─ world/
│  ├─ renderer.ts
│  ├─ particles.ts
│  ├─ finale.ts
│  ├─ wish.ts
│  └─ audio.ts
├─ ui/
│  ├─ controls.ts
│  ├─ wish-modal.ts
│  └─ share.ts
└─ lib/
   └─ supabase.ts
```

우선 분리할 기능:

1. 서신
2. 오디오
3. 실시간 통신
4. Canvas 렌더러
5. 공유 상태
6. 모바일 컨트롤

분리 시 함수는 방의 상태를 외부에서 주입받는 형태가 적합합니다.

```javascript
setSceneState({
  background: 'night',
  tree: 'pine',
  snowLevel: 60,
  finaleEndsAt: 1787000000000
});
```

## 권장 아키텍처

```text
사용자 모바일 또는 데스크톱
        │
        ▼
Vercel 프론트엔드
        │
        ├─ Supabase Presence
        ├─ Supabase Realtime Broadcast
        ├─ Supabase PostgreSQL
        └─ Supabase Storage
```

모든 기기가 동일한 애니메이션 프레임을 재생할 필요는 없습니다.
중요한 것은 방의 상태와 순간 이벤트를 서버 기준 시각으로 동기화하는 것입니다.

## 실시간 동기화 대상

장기 상태:

- 피날레 시작 시각과 종료 시각
- 트리 종류
- 배경 모드
- 눈 내림 상태
- 장식 상태
- 스노우볼 모드
- 최근 마법 서신

Presence 또는 짧은 Broadcast 이벤트:

- 접속자 수
- 접속자 닉네임
- 이모지 반응
- 손 흔들기 반응
- 터치 반응
- 피날레 시작 알림
- 장식 애니메이션 발사

고빈도 드래그는 드래그 중에는 로컬로만 처리하고, 드래그 종료 시 최종 상태만 전송합니다.

## 피날레 시간 동기화

모바일 기기마다 현재 시각 차이가 발생할 수 있으므로 상대 타이머 대신 절대 시각을 사용합니다.

```javascript
const finalePayload = {
  action: 'start-finale',
  startedAt: Date.now() + 1000,
  endsAt: Date.now() + 301000,
  revision: 12
};
```

모든 기기는 `startedAt`과 `endsAt`을 기준으로 피날레를 재생합니다.
더 오래된 이벤트는 `revision`과 `updatedAt`으로 무시합니다.

## Supabase 초기 모델

```sql
create table public.rooms (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null default 'Christmas Living World',
  settings jsonb not null default '{}',
  revision bigint not null default 0,
  created_at timestamptz not null default now()
);

create table public.messages (
  id bigint generated always as identity primary key,
  room_id uuid references public.rooms(id) on delete cascade,
  user_id uuid,
  nickname text not null,
  body text not null check (char_length(body) between 1 and 200),
  created_at timestamptz not null default now()
);

create table public.wishes (
  id bigint generated always as identity primary key,
  room_id uuid references public.rooms(id) on delete cascade,
  user_id uuid,
  text text not null check (char_length(text) <= 28),
  seal_col text not null,
  y_offset integer not null,
  phase real not null,
  created_at timestamptz not null default now()
);

alter table public.messages enable row level security;
alter table public.wishes enable row level security;
```

운영 단계에서는 정책을 익명 또는 인증 사용자 기준으로 제한해야 합니다.

## 공유 및 접속 구조

권장 URL:

```text
https://service.vercel.app/r/room-slug
```

방 접속 흐름:

1. 방 URL에서 방 ID 또는 slug 추출
2. 익명 사용자 세션 또는 로그인 세션 생성
3. 방과 최근 상태 조회
4. Realtime Presence 채널 구독
5. Broadcast 채널 구독
6. 접속자 수 갱신
7. 네트워크 복구 시 방 상태 다시 조회

공유 우선순위:

1. 모바일 `navigator.share()`
2. 실패 시 Clipboard API
3. 실패 시 주소 선택 안내

기존 해시 기반 서신 공유는 호환성 기능으로 유지할 수 있으나, 장기적으로는 방 URL과 데이터베이스 방식을 우선합니다.

## 보안 및 운영

- 익명 키와 서비스 키 분리
- 서비스 키는 브라우저 코드에 포함 금지
- 서신과 채팅 길이 제한
- 방당 서신과 장식 수량 제한
- 금지어 필터와 신고 기능
- 피날레 반복 실행 제한
- Broadcast 및 PostgreSQL 삽입 레이트 리밋
- 익명 사용자의 방 설정 변경 권한 제한
- 운영자 삭제 기능
- RLS 정책 적용
- 문제 발생 시 방 단위 잠금 기능

## 먼저 해야 할 작업

현재 단계에서는 백엔드 기능을 먼저 붙이기보다 아래 순서가 적합합니다.

### 1단계: 모바일 기준선 확보

우선순위가 가장 높습니다.

해야 할 작업:

- 현재 HTML을 Vite 또는 정적 빌드 구조로 옮기기
- 모바일 터치 컨트롤 크기 확대
- DPR과 입자 수 제한
- Pointer Events 통합
- 숨김 페이지와 복귀 동기화
- iPhone Safari와 Android Chrome에서 기본 동작 검증

이 단계가 끝나야 실시간 기능을 여러 기기에 붙였을 때 성능 문제가 코드 전체 문제인지 네트워크 문제인지 구분할 수 있습니다.

### 2단계: 프로젝트 구조 분리

해야 할 작업:

- 현재 HTML을 작은 모듈로 분리
- 서신, 오디오, Canvas 루프와 모바일 컨트롤 분리
- 공유 상태를 한 객체로 관리
- 로컬 상태와 서버 상태 분리

권장 시작 순서:

1. `wish`
2. `scene-state`
3. `renderer`
4. `audio`
5. `realtime`

### 3단계: 단일 방 실시간 MVP

해야 할 작업:

- Supabase 익명 접속
- 방 생성 또는 방 조회
- Presence 접속자 표시
- 마법 서신 Broadcast
- 마법 서신 PostgreSQL 저장
- 피날레 시작 시각 동기화
- 장식 또는 트리 변경 동기화

첫 MVP 범위에는 채팅을 포함하지 않는 것이 좋습니다.
접속자 수, 서신, 피날레만 먼저 검증하면 네트워크 구조를 빠르게 확인할 수 있습니다.

### 4단계: 채팅과 운영 기능

실시간 MVP가 안정화된 후 추가:

- 실시간 채팅
- 반응 전송
- 신고와 삭제
- 방 잠금
- 접속자 닉네임
- 관리자 제어

### 5단계: 배포와 실제 기기 테스트

- Vercel 배포
- iOS Safari 테스트
- Android Chrome 테스트
- 가로 모드와 노치 테스트
- 가상 키보드 열림 테스트
- 저사양 Android 테스트
- 10대 이상 동시 접속 테스트
- 네트워크 끊김과 재접속 테스트
- PWA 설치 테스트

## 권장 첫 실행

다음 순서로 시작하는 것을 권장합니다.

1. 현재 HTML을 Vite 정적 프로젝트로 이전
2. 모바일 컨트롤 크기를 `44px` 중심으로 수정
3. Canvas DPR 상한을 기기 프로필별로 조정
4. 숨김 페이지 복귀와 피날레 시각 동기화 보완
5. iPhone과 Android에서 화면, 터치, 오디오 검증
6. Supabase 프로젝트와 단일 방 생성
7. Presence와 마법 서신 실시간 동기화 구현
8. 피날레 동기화 구현
9. 장식 상태 동기화 구현
10. 채팅과 운영 기능 추가

## 모바일 검증 기록

### 반응형 뷰포트 검증

- 세로 `390 x 844`: 가로 오버플로우 없음
- 세로 `412 x 915`: 가로 오버플로우 없음
- 가로 `844 x 390`: 모든 좌우 컨트롤이 화면 내부에 위치
- 세로 모달의 입력창 높이: `44px`
- 원형 모바일 컨트롤의 최소 높이와 너비: 약 `44px`
- 서신 모달 닫기 버튼과 인장 영역이 겹치지 않도록 세로 스크롤과 컨텐츠 간격 보완

### 발견 및 수정 사항

- Vite 개발 모드에서 CSP가 외부 스크립트와 환경 모듈을 차단하는 문제 발견
- `script-src 'self' 'unsafe-inline'`으로 수정
- `connect-src`에 Supabase와 WebSocket 주소를 허용하도록 구성
- 모달에 `overflow-y: auto`와 `overscroll-behavior: contain` 적용
- 가로 모드의 좌우 컨트롤 간격을 화면 높이 기준으로 축소

### 가로 화면 버그 수정 QA

- 이름표와 메뉴 끄기 버튼이 텍스트 폭에 따라 겹칠 수 있는 문제 수정
- 가로 모드에서는 두 상단 버튼을 `44 x 44px` 원형 고정 버튼으로 변경
- 가로 모드 컨트롤의 떠다니는 애니메이션을 제거하여 안정적인 터치 위치 확보
- 가로 모드 상단 이름표와 메뉴 끄기 버튼을 동일한 `44 x 44px` 원형 디자인으로 통일
- 가로 모드 좌우 첫 번째 컨트롤을 상단 아이콘보다 아래로 내려 이름표와 시각적 겹침 제거
- 가로 모드 이름표와 메뉴 끄기 버튼을 상단 같은 줄 양 끝에 배치
- 좌우 컨트롤 레일은 상단 유틸리티 아이콘 아래 `64px`부터 시작
- 일반 가로 화면의 좌우 메뉴 아이콘은 `50px` 간격으로 배치
- `320px` 이하 가로 화면은 비핵심 엽서, 장식, 적설 컨트롤을 숨기고 좌우 각 5개 아이콘만 표시
- `844 x 390` 가로 화면에서 모든 좌우 메뉴 아이콘 간 겹침 없음 확인
- `844 x 390` 가로 화면에서 이름표와 배경 컨트롤 겹침 재검증: 겹침 없음
- `844 x 390`, `667 x 375`, `568 x 320` 가로 화면에서 화면 경계 이탈 없음
- 세로 `390 x 844`, `412 x 915`, `320 x 568` 화면에서 화면 경계 이탈 없음
- 이름표와 메뉴 끄기 버튼 간 겹침 없음
- `375px` 이하 가로 화면에서 장식 컨트롤 간격 축소
- `360px` 이하 가로 화면에서 장식 컨트롤을 숨겨 화면 밖 이탈 방지
- 주요 컨트롤은 가로 모드에서도 애니메이션 없이 고정 위치 유지

### Galaxy S25 기준 검증

검증 뷰포트:

- 세로: `360 x 780`
- 세로: `412 x 915`
- 가로: `780 x 360`
- 가로 넓은 화면: `915 x 412`
- CDP를 통한 DPR: `3`

검증 결과:

- 세로와 가로 모두 가로 오버플로우 없음
- 세로와 가로 모드 모두 화면 경계 밖 컨트롤 없음
- 이름표와 메뉴 버튼 겹침 없음
- 세로 서신 모달이 화면 내부에 위치하며 입력창 높이 `44px`
- 가로 피날레 시작 및 300초 절대 시각 상태 정상 동작
- 세로에서 가로로 회전해도 피날레 상태와 종료 시각 유지
- 가로에서 다시 세로로 회전해도 피날레 상태 유지
- DPR 3 환경에서도 가로 오버플로우와 상단 겹침 없음

현재 Galaxy S25 기준 추가 수정 사항:

- 가로 높이 `360px` 이하에서는 장식 컨트롤을 숨김 처리
- 가로에서 상단 버튼을 원형 `44 x 44px`로 고정
- 가로 컨트롤 애니메이션을 제거하여 회전 및 터치 위치 안정화

### 실기기에서 아직 확인할 항목

브라우저 자동화는 데스크톱 Chromium 엔진의 모바일 뷰포트 검증이므로 아래 항목은 실제 iPhone Safari와 Android Chrome에서 최종 확인해야 합니다.

- iOS 노치와 홈 인디케이터의 safe-area 동작
- iOS 가상 키보드가 열릴 때 모달 높이 변화
- iOS의 `100dvh`와 주소창 표시 높이 변화
- Safari의 오디오 컨텍스트 초기화
- Chrome의 DPR 및 저전력 모드
- 실제 터치 드래그와 두 손가락 확대 축소
- 앱 백그라운드 복귀 후 피날레 시간 보정
- Web Audio 재개 동작

### 세로 적설면 조정

- 이전 세로 적설면 높이 축소를 되돌려 적설량이 자연스럽게 증가하도록 유지
- 세로 화면의 이중 적설면 오버레이를 제거
- 세로 산맥의 별도 회색 면을 투명 처리
- 세로 밤 모드 적설면을 흰색과 밝은 하늘색 그라데이션으로 변경
- 세로 적설면 파형을 가로보다 완만한 비율로 조정하여 사각 박스 느낌 완화
- 적설면 곡선과 흰눈 가장자리선을 유지해 눈 높이와 바닥 시각이 연동되도록 유지
- 세로와 가로에서 적설량의 실제 눈 높이 계산은 동일하게 유지
- 세로에서는 가로 전용 산맥 능선 면을 그리지 않도록 방향 분기 적용
- 가로에서는 기존 산맥 능선과 적설면을 유지
- 세로와 가로 모두 가로 오버플로우 없음 확인
- 적설량 `99%` 상태에서 세로와 가로 적설면 렌더링 검증

## 결론

지금은 백엔드 구조를 먼저 만드는 것보다 다음 순서가 가장 효율적입니다.

**기존 월페이퍼 모바일 안정화 → 코드 모듈 분리 → 단일 방 실시간 MVP → 채팅 및 운영 기능 → 배포 검증**

특히 모바일이 대부분을 차지하므로 DPR 제한, 터치 크기, 렌더링 루프 제어와 접속 복구를 먼저 완성한 뒤 Supabase 동기화 기능을 붙이는 것이 실패 가능성을 크게 줄입니다.
