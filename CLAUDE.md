# CLAUDE.md

@AGENTS.md

이 파일은 이 저장소에서 작업할 때 Claude Code(claude.ai/code)에게 지침을 제공합니다.

## 이 저장소는 무엇인가

LIFE,FIT web — 사용자의 라이프스타일 선호도를 바탕으로 서울의 행정동(427개 중 하나)을
추천해주는 FastAPI 서버 + 정적 프론트엔드입니다(예전에는 Flask였으나 전환됨). 이 저장소는
UI와 HTTP 레이어**만** 담당합니다. 모든 추천 로직과 LLM 호출은 형제 저장소인 `life-fit-embed`에
있으며, 이 저장소는 `sys.path`를 통해 이를 직접 임포트합니다(pip 설치 방식이 아님).

## 필수 폴더 구조

이 저장소는 반드시 `life-fit-embed`와 같은 레벨에 위치해야 합니다:

```
life-fit/
├── life-fit-embed/   # 추천 엔진 (DB, LLM, 파이프라인) — 별도 저장소
└── life-fit-web/     # 이 저장소
```

`services/engine.py`는 `../life-fit-embed`를 `sys.path`에 추가하고 여기서
`app.features.pipeline_api`, `app.core.db`, `app.features.region_explain`,
`app.features.chat`, `app.features.admin`, `app.features.auth`를 임포트합니다. `life-fit-embed`가 없거나 이름이
잘못되면 서버는 임포트 시점에 `ModuleNotFoundError: No module named 'app'` 오류로 실패합니다.
`life-fit-embed`는 자체 `.env`에 `ANTHROPIC_API_KEY`와 `data/life.db`(약 216MB, git에 포함되지
않음)가 필요합니다 — 해당 저장소의 README를 참고하세요.

## 실행 방법

```bash
py -m pip install fastapi uvicorn pydantic pandas numpy python-dotenv
py -m uvicorn main:app --reload --port 5000
```

`http://127.0.0.1:5000`에서 서비스됩니다. 이 저장소에는 테스트 스위트, 린터, 빌드 단계가
없습니다 — 대신 각 `services/*.py` 파일에 `if __name__ == "__main__":` 스모크 체크가 있으며,
해당 모듈을 단독으로 점검하려면 직접 실행하면 됩니다(예: `py services/coords.py`,
`py services/engine.py`, `py services/floorplan.py`).

Kakao Maps JS 키는 `frontend/index.html`에 내장되어 있습니다. Kakao Developers 콘솔의 Web
플랫폼에 `http://127.0.0.1:5000`이 등록되어 있어야 하며, 그렇지 않으면 지도가 아무 오류 없이
렌더링되지 않습니다.

## 아키텍처

**요청 흐름:** `frontend/main.js` → `frontend/ui/*.js` → FastAPI 앱의 API 라우트
(요청 본문은 pydantic 모델로 검증됨) → `services/engine.py`가 형제 패키지인 `life-fit-embed`를
호출 → 응답을 재구성해 JSON으로 반환 → 프론트엔드가 지도 핀/카드를 렌더링.

- `main.py` — FastAPI 앱 설정과 정적 파일 서빙(`StaticFiles` 마운트로 프론트엔드 +
  `data/LH평면도` 이미지)**만** 합니다. 라우트는 전부 `routers/`에 있고 여기서는
  `include_router`만 합니다.
- `routers/recommend.py` — `/api/predict`, `/api/region`, `/api/region/explain`, `/api/chat`,
  `/api/regions/gudong`. `/api/predict` 응답에서 지역명 앞에 `서울특별시`를 붙이는 것도
  이 파일입니다(엔진이 주는 `"구 행정동명"`은 접두어가 없음).
- `routers/lifetype.py` — `/api/lifetype`, `/api/lifetype/keywords`. 1차 유형 판정입니다.
- `routers/admin.py` — `/api/admin/*`. `Authorization: Bearer <ADMIN_TOKEN>` 헤더를 요구하고,
  수정(PATCH)은 `.env`의 `ADMIN_WRITE_ENABLED=1`까지 있어야 통과합니다.
  `/summary`는 대시보드가 쓰는 집계 한 덩어리(카운트 + 차트 8종 + 최근 수정)이고
  `/logs`는 `admin_log` 표를 읽습니다. 둘 다 엔진의 `dashboard()`·`recent_logs()`를 부릅니다.
  쓰기 스위치 상태(`write_enabled`)는 이 저장소의 `.env`가 갖고 있으므로 엔진이 아니라
  여기서 `/ready`·`/summary` 응답에 붙입니다.
- `routers/survey.py` — `/api/survey`. 서술형 설문 15문항을 받아 `services/persona_type.py`로
  축 점수·가중치를 규칙 기반(LLM 없이)으로 계산하고, `/api/predict`와 같은 자리
  (`recommend_by_weights_explained`)로 추천을 돌립니다. **첫 화면의 "즉시 추천 보기" 경로는
  아직 이 엔드포인트를 안 씁니다** — `frontend/signup.html`은 지금도 답변을 문장으로 이어 붙여
  `/api/predict`의 `query`(LLM 경로)로 보냅니다(`ui/search.js`의 `SURVEY_KEY` 처리부). 반면
  **회원가입 저장 경로**(`routers/auth.py`의 `/api/signup`)는 같은 규칙 기반 로직
  (`persona_type.profile()`)을 이미 쓰고 있습니다 — 두 경로가 같은 계산을 다른 목적으로
  쓰는 상태라, 프론트를 `/api/survey`로 옮길 때는 이 차이를 먼저 확인하세요.
- `routers/likes.py` — `POST/DELETE /api/likes`. 지도 핀 모달의 좋아요 버튼(`reason.js`의
  `bindLikeButton`)이 부릅니다. `anonId`(비로그인 익명 ID 또는 로그인 후 `customerId`) +
  `gu`/`dong`만 받습니다.
- `routers/auth.py` — `/api/login`, `/api/check-id`, `/api/signup`, `/api/auth/me`. 로그인은
  성공하면 `customerId`만 돌려주고, 프론트가 이를 `localStorage`의 `lf-anon` 키에 그대로 덮어씁니다
  (`frontend/lib/state.js`의 `getAnonId()`) — 그래서 비로그인 익명 ID와 로그인 후 customerId가
  같은 저장소 칸을 씁니다. `isLoggedIn()`은 별도 플래그 없이 `getAnonId()`가 `C\d+` 형태인지로
  로그인 여부를 가릅니다. `/api/signup`은 계정 생성과 회원 적재를 한 번에 합니다 —
  `services/persona_type.py`의 `profile()`(7지표 가중치)과 `answers_to_persona()`(persona 9칸
  매핑)를 돌려 `services.engine.signup()` → 엔진의 `create_member()`로 넘깁니다.
- `services/engine.py` — **`life-fit-embed`를 알고 있는 유일한 파일**입니다. 다른 추천 엔진으로
  교체하려면 여기 있는 import 줄만 바꾸면 됩니다(README의 "다른 엔진 붙이기" 참고).
  7개 라이프스타일 지표의 한국어⇄영어 매핑(`KEY_MAP`)도 여기 하나만 있습니다 — 다른 파일에서
  다시 적지 말고 import 하세요.
- `services/coords.py` — `data/동_좌표.csv`(427행)를 임포트 시점에 메모리 내
  `(구, 동) → (lat, lng)` 딕셔너리(`COORDS`)로 한 번만 로드합니다. `lookup_coords`와
  `/api/regions/gudong`이 이를 읽어옵니다. pandas가 아닌 `csv`를 사용합니다.
- `services/lifetype.py` — 1차 유형 판정. 고른 키워드를 축 점수로 바꾸고 유형 이름과 7지표
  가중치를 만듭니다. **LLM을 쓰지 않습니다** — 의존성이 `random` 뿐입니다. 4개 축(EI/BQ/TP/WD),
  16유형, `AXIS_TO_WEIGHT` 표가 여기 하나뿐인 원본입니다 — `services/persona_type.py`가 이를
  그대로 import해서 씁니다.
- `services/persona_type.py` — 2차(서술형 설문) 유형 판정. `services/lifetype.py`의 축·유형
  표를 그대로 가져다 쓰고(따로 베끼지 않음), 15문항 답변을 키워드 사전으로 규칙 기반 채점합니다.
  `first_axes`를 주면 1차 결과를 덮어쓰지 않고 보강합니다(`merge_axes`). LLM 채점용
  `build_llm_prompt`/`parse_llm_scores`도 있지만 `profile()`은 지금도 규칙 기반만 씁니다(추후
  확장 자리). `answers_to_persona()`는 별개 함수로, 문항을 persona 9칸으로 합치고
  `_MIN_LENGTH`(20자) 미만인 칸은 통째로 뺍니다 — `routers/auth.py`의 `/api/signup`이 이를
  씁니다. 이 함수가 쓰는 `PERSONA_MAP`은 `frontend/signup.html`이 화면 표시용으로 갖고 있는
  같은 이름의 JS 객체와 **글자까지 같아야** 합니다(한쪽만 고치면 화면에 보이는 요약과 실제
  저장되는 persona 문장이 어긋납니다).
- `services/typespot.py` — 1차 유형에 어울리는 동네 2곳. `life.db`(없으면
  `master_dataset_v3.csv`)를 `_find()`로 형제 폴더에서 찾아 **그 표 하나만** 읽습니다.
  시세도 그 안에 있습니다(`아파트_전세_보증금`) — 따로 열 파일이 없습니다. 시세는
  "서울 전세 중앙값의 0.65~1.35배" 밴드로 후보를 거르는 데 씁니다(예산을 아직 안 받은
  단계라 아무나 못 가는 동네를 보여 주지 않으려는 것).
- `services/floorplan.py` — LH 평면도 CSV(cp949 인코딩)를 임포트 시점에 pandas로 로드합니다.
  `find_floorplan(area)`는 *실제로 디스크에 이미지 파일이 존재하는* 평면도 중 면적이 가장
  가까운 것을 선택합니다.
- `frontend/` — 빌드 단계도, 프레임워크도 없습니다. `index.html`이 `main.js` 하나만 모듈로
  불러오고 나머지는 `import`가 끌고 옵니다. `lib/`는 공용(서버 호출·공유 상태·문자열 다듬기),
  `ui/`는 화면 단위입니다.
- `frontend/admin.html` — **일체형 단일 페이지**입니다(HTML+CSS+JS가 한 파일).
  왼쪽 내비게이션으로 네 화면을 오갑니다: **대시보드**(집계·차트), **회원**(목록+상세),
  **행정동**(목록+지표 12개), **시스템**(상태·캐시·수정 이력). 토큰은 `prompt()`가 아니라
  첫 화면 카드에서 받고, 401이 오면 그 화면으로 되돌아갑니다.
  차트는 바깥 라이브러리 없이 HTML·SVG로 그립니다(`bars`/`cols`/`donut`/`area` 네 함수).
  테마는 `:root`에 라이트 값을 두고 다크 값을 **두 벌** 적습니다 —
  `@media (prefers-color-scheme: dark)`는 크롬·OS 설정용,
  `:root[data-theme="dark"]`는 화면 토글용이며, 토글이 이기도록 media 쪽에
  `:not([data-theme="light"])`를 걸어 둡니다. 한쪽만 고치면 둘 중 하나가 어긋납니다.
  **저장은 처음 값과 달라진 칸만 보냅니다**(`collectPatch`) — 전부 보내면 페르소나를
  안 고쳤어도 벡터를 다시 만들고, 수정 이력에 "26칸 고침"만 남아 무엇을 바꿨는지 알 수 없습니다.
- `frontend/signup.html` — 역시 **일체형 단일 페이지**입니다(HTML+CSS+JS가 한 파일). 첫 화면과
  공유하는 코드가 없어서 나누면 파일만 늘어납니다. `<script type="module">`로 `lib/api.js`의
  `signup()`을 불러 `POST /api/signup`을 직접 부릅니다(예전에는 저장 기능이 없어 일반
  `<script>`였습니다 — 지금은 아닙니다). `menu.js`의 회원가입 폼에서 받은 아이디·비밀번호를
  `sessionStorage`의 `lifefit-pending-signup`으로 넘겨받아 이어서 씁니다.

### 화면 흐름 — 1차와 2차

첫 화면은 두 단계입니다. 이 구분을 모르고 고치면 엉뚱한 곳을 건드리게 됩니다.

| | 부르는 API | LLM | 담당 파일 |
|---|---|---|---|
| **1차** 유형 판정 | `/api/lifetype` | ✗ (즉시) | `ui/search.js` → `ui/lifetype.js` |
| **2차** 추천 | `/api/predict` | ✓ (3~6초) | `ui/search.js` `runPredict()` |

1차가 LLM을 안 쓰는 이유는 "즉시 나오는 맛보기"여야 키워드를 바꿔 가며 여러 번 눌러 보기
때문입니다. 지역 선정은 검색이 아니라 채점이라(427개 동이 전부 지표 점수를 가짐) 가중치만
있으면 순위가 나오며 매칭 실패가 없습니다.

`ui/search.js`와 `ui/lifetype.js`는 **서로 import 하지 않습니다.** `showTypeCard`가
`onContinue`/`onSkip` 콜백을 받는 구조라 순환 import가 생기지 않습니다 — 이 구조를 유지하세요.

### API 계약

- `POST /api/predict` — 요청 본문은 `{ query: "..." }`(LLM이 텍스트를 7개 지표 가중치로 변환)
  또는 영어 키 `greenery, safety, transport, commercial, medical, education, culture` 아래의
  슬라이더 값 중 하나입니다. `area`/`bldgType`/`dealType`과 금액 필드도 함께 받습니다.
  1차에서 넘어왔다면 `firstWeights`/`firstSpots`/`typeName`이 함께 옵니다 —
  `firstWeights`는 **슬라이더를 안 만졌을 때만**(전부 기본값 3) 적용됩니다.
  응답: `score`, `topRegions`(좌표 포함, `name`에 `서울특별시` 접두어, 각 항목에 `fromFirst`),
  `firstTypeName`, `droppedFromFirst`, `floorplanPath`, `fallback`, `explanation`,
  `weights`, `housing`.
- `POST /api/lifetype` — 요청 `{ query }`. 응답은 유형 판정 결과 전체 + `spots`(동네 2곳) +
  `dataStatus`. `GET /api/lifetype/keywords`는 첫 화면에 뿌릴 키워드를 줍니다 —
  프론트에 하드코딩하면 `services/lifetype.py`와 어긋나므로 반드시 서버에서 받으세요.
- `POST /api/region` — 요청 `{ gu, dong }`, 지도 핀 클릭 시 인근 시설 개수/항목을 반환합니다.
  427개 동 전체 점수를 다시 계산하지 않도록 `/api/predict`와 의도적으로 분리되어 있습니다.
- `POST /api/region/explain` — 동네별 개별 LLM 설명. 시설 정보는 즉시 나오지만 설명은 3~5초
  걸려서 `/api/region`과 나눴습니다.
- `GET /api/regions/gudong` — `{구: [동...]}`. 25개 구 / 427개 동. 회원가입 2단 드롭다운용.
- `POST /api/survey` — 요청 `{ answers: {p1, p2, ...}, firstAxes? }`. `services/persona_type.py`가
  규칙 기반으로 축·가중치를 계산해 `/api/predict`와 같은 추천 함수를 LLM 가중치 추정 없이
  바로 돌립니다. 응답에 `typeCode`/`typeName`/`axisScores`/`household`/`weights`/`topRegions`가
  담깁니다. 위에서 언급했듯 **첫 화면의 즉시 추천 경로는 아직 이 엔드포인트를 호출하지
  않습니다** (회원가입 저장 경로는 별도로 같은 로직을 씁니다 — 위 `routers/auth.py` 참고).
- `POST /api/login` — 요청 `{ loginId, password }`. 성공하면 `{ customerId }`만 돌려줍니다.
  틀리면 401. 세션이나 쿠키는 안 씁니다 — 프론트가 `customerId`를 `lf-anon` 자리에 저장해
  그 뒤로는 익명 ID 대신 이 값으로 좋아요/기록을 남깁니다.
- `GET /api/check-id?loginId=...` — 회원가입 화면의 중복확인 버튼. `{ available: bool }`.
- `POST /api/signup` — 요청 본문은 `LoginRequest` + 기본정보(`name`/`gender`/`age`/`city`/
  `cityDong`/`workCity`/`workDong`/`phone`/`email`) + `answers`(설문 15문항 원본, 생략 가능).
  성공하면 `{ customerId }`, 아이디가 이미 있으면 409. 설문을 건너뛰어도 계정은 만들어집니다.
- `GET /api/auth/me?customerId=...` — 마이페이지가 부릅니다. 회원 없으면 404.
- `POST /api/likes` / `DELETE /api/likes` — 요청 `{ anonId, gu, dong }`. 지도 핀 모달의
  좋아요 버튼이 부릅니다.
- `GET /api/history?anonId=...` — 검색·대화 기록. 응답 `{ searches: [...], chats: [...] }`.
  메뉴의 "검색 및 대화 기록"이 부릅니다.

## 회원 데이터 3계층 (설문·회원가입을 건드릴 때 필수)

설문과 회원가입 폼은 **이미 존재하는 스키마에 맞춰 만들어져 있습니다.** 키 이름을 바꾸면
나중에 DB 적재를 붙일 때 변환 코드를 새로 써야 하므로 함부로 고치지 마세요.

`POST /api/signup`(`routers/auth.py`)이 세 계층을 한 요청으로 채웁니다 — 더 이상 "아직
없음"이 아닙니다.

| 계층 | 저장 위치 | 무엇이 채우는가 |
|---|---|---|
| customer | `life-fit-embed/data/customers_v2.csv` | 회원가입 기본정보(이름·성별·나이·거주/직장 구·동 등) |
| preferences | `life-fit-embed/data/user_preferences.csv` | `persona_type.profile()`이 설문 답변에서 뽑은 7지표 가중치 |
| persona | `CHUNK_COLUMNS` 9칸 (`app/core/config.py:49`) | `persona_type.answers_to_persona()`가 15문항 답변을 매핑 |

**설문 문항 → persona 칸** (`services/persona_type.py`의 `PERSONA_MAP` — `signup.html`이
화면 표시용으로 갖고 있는 같은 이름의 JS 객체와 글자까지 같아야 합니다):

| 문항 | 칸 |
|---|---|
| P1 P2 | `professional_persona` |
| S1 S2 | `sports_persona` |
| A1 A2 H1 | `arts_persona` |
| T1 T2 | `travel_persona` |
| C1 C2 | `culinary_persona` |
| F1 F2 | `family_persona` |
| G1 G2 | `cultural_background` |
| — | `persona`, `career_goals_and_ambitions` — **비워 둠** |

`persona`는 "전기태 씨는 …한 인물입니다" 같은 **총괄 요약**이라 문항 하나로 대신할 수 없고,
`career_goals_and_ambitions`는 대응 문항이 아직 없습니다. 빈 칸은 청크가 안 만들어질 뿐
나머지 칸으로 추천이 돌아갑니다.

**저장용 persona에는 질문 라벨을 붙이지 마세요.** 붙이면 모든 회원이 동일한 라벨 문장을
갖게 되어 서로 비슷해 보이고, `find_similar_members()`의 이웃 찾기가 무의미해집니다.
(검색어로 보낼 때는 머리말을 붙여도 됩니다 — Claude가 읽는 용도라 다릅니다.)

## 알려진 함정

**`services/price.py`를 되살리지 마세요.** 예산 감점은 엔진이 `search(housing_override=…)`
안에서 처리합니다. 웹에도 `apply_budget()` 같은 것을 두면 **예산이 두 번 적용되어 오류 없이
결과가 틀어집니다.** `front-ds-v2` 브랜치에는 아직 `price.py`와 `data/시세_*.csv`가 남아
있으니 거기서 파일을 가져올 때 주의하세요.

**데이터 파일을 `life-fit-web/data/`에 복사해 두지 마세요.** `life-fit-embed/data/`에 원본이
있고 `typespot.py`의 `_find()`가 형제 폴더를 찾습니다. 사본을 만들면 두 벌이 되어 언젠가
어긋납니다. 이 저장소의 `data/`에는 웹 전용 자료(동 좌표, LH 평면도)만 둡니다.

**시세를 별도 CSV에서 읽지 마세요.** `master_dataset_v3` 안에 이미 동마다 들어 있습니다.
예전에 `life-fit-web/data/시세_지역별.csv`를 따로 읽던 코드가 있었는데 두 가지가 잘못돼
있었습니다. ① 원본이 엔진 쪽에 있는데 사본을 만들어 5천 줄이 두 벌이 됨.
② CSV의 `(자치구명, 지역명)`과 DB의 `(구, 행정동명)` 이름이 안 맞아 **427개 중 180개가
시세 없음으로 빠짐**. 같은 표에서 꺼내면 둘 다 사라집니다(지금은 427/427).

**`status()`의 `*Found`는 파일 존재 여부일 뿐입니다.** 예전에 `priceFound: True`인데도
`_load_price()`가 빈 딕셔너리인 적이 있었습니다 — 없는 칸(`기준금액`)을 읽어 매 줄이
`except KeyError`로 걸러졌고, 그 탓에 시세 밴드가 한 번도 안 돌았는데 아무도 몰랐습니다.
그래서 값이 실제로 실렸는지 보는 `priceLoaded`를 뒀습니다.
**데이터가 붙었는지 확인할 때는 파일 존재가 아니라 실린 개수를 보세요.**

**`MIN_LENGTH = 20`(`app/core/config.py`)을 낮추지 마세요.** `make_chunks()`는 회원
임베딩과 지식베이스 청킹이 **함께 쓰는** 함수라, 설문 하나 때문에 427개 동 청킹까지 바뀝니다.
게다가 기존 회원 900개 청크의 실측 분포가 최소 55자 / 중앙 138자라 이 값은 지금 아무것도
거르지 않습니다 — 낮추면 새로 들어올 짧은 답변만 통과시킵니다. 짧은 persona가 통과하면
엉뚱한 이웃이 뽑히고 그들의 7지표를 신규 회원이 물려받습니다(오류 없이 조용히 틀림).
자세한 내용과 권장 대안은 README의 "그 전에 확인해야 할 것" 참고.

**`services/persona_type.py`에 축·유형 표를 다시 적지 마세요.** EI/BQ/TP/WD 4개 축, 16유형,
`AXIS_TO_WEIGHT`는 `services/lifetype.py`가 원본입니다. 예전 `Lifestyle-type/2차유형.py`가
독립된 사본을 갖고 있다가 실제로 어긋난 적이 있습니다(README 참고). 1차와 2차가 같은 유형
이름·가중치를 내야 하므로 항상 `from services import lifetype as lt`로 가져다 쓰세요.

**`frontend/index.html`의 `<script>`는 `main.js` 하나뿐이어야 합니다.** `front-ds-v2`
브랜치는 `script.js`/`search.js`/`menu.js`를 각각 불러오는 옛 구조입니다. 그쪽에서 마크업을
가져올 때 script 줄까지 따라오면 모듈과 옛 monolith가 동시에 돌아 조용히 깨집니다.

**`onclick` 속성으로 모듈 함수를 부를 수 없습니다.** ES 모듈 스코프라 전역에서 안 보입니다.
이벤트는 JS에서 `addEventListener`로 연결하세요(`main.js` 아래쪽 주석 참고).

**모달 여는 클래스는 `.is-open`입니다.** 메뉴·로그인·추천 사유·1차 유형 카드가 전부 이
관례를 씁니다. `front-ds-v2`는 `.show`를 쓰므로 코드를 옮길 때 바꿔야 합니다.

**`frontend/script.js`와 `frontend/search.js`(둘 다 `frontend/` 바로 아래, `ui/` 밖)는
로드되지 않습니다.** `index.html`이 부르는 스크립트는 `main.js` 하나뿐이고, 실제로 쓰이는
파일은 `frontend/ui/search.js`(모듈)입니다. 이름이 비슷해 헷갈리기 쉽고, 과거 병합에서
실제로 이 죽은 파일에 기능 수정이 들어간 적이 있습니다(반영 안 됨을 나중에 발견). 프론트
동작을 고칠 땐 `frontend/ui/` 안의 파일인지부터 확인하세요.

## 보안 주의사항

API 키, 토큰, 기타 비밀 정보는 반드시 `.env`(gitignore 처리됨)에 두고 절대 커밋하지 마세요.
추천 엔진이 사용하는 Anthropic 키는 이 저장소의 `.env`가 아닌 `life-fit-embed/.env`에
있습니다. 관리자 토큰(`ADMIN_TOKEN`)은 이 저장소의 `.env`입니다.

## 진단·수정 기록은 study.md에 남깁니다

버그 진단, 수정 전/후 코드 비교, 초보자용 설명처럼 과정을 자세히 풀어 쓰는 기록은
`study.md`에 적습니다. 여기 CLAUDE.md에는 저장소의 현재 사실 관계만 간결하게 유지합니다.

## 다음에 할 일

**회원가입/로그인/좋아요/기록/마이페이지 백엔드는 완료되어 있습니다**
(`routers/auth.py`, `routers/likes.py`, `POST /api/signup`이 `persona_type.profile()` +
`answers_to_persona()`로 실제 적재까지 합니다). 아래는 그 다음으로 남은 것들입니다.

1. **설문 최소 길이 실험** — 기존 회원 100명을 정답지로 삼아 5/10/15자 역테스트.
   최소 길이를 추측이 아니라 숫자로 정할 수 있습니다(README 참고). `answers_to_persona()`는
   지금 20자 미만 칸을 통째로 빼는 식으로만 막아 뒀습니다 — 이 실험이 안 끝난 임시 조치입니다.
2. **LLM persona 정제** — 목적은 "짧은 답 늘리기"가 아니라 "기존 데이터와 문체 맞추기".
   새 사실 추가·근거 없는 추론은 금지 — 환각이 그대로 DB에 남습니다.
3. **`career_goals_and_ambitions` 문항 추가** 또는 정제 단계에서 생성.
4. **첫 화면 즉시 추천 경로를 `/api/survey`로 전환할지 결정** — 지금은 `signup.html`이
   즉시 추천을 볼 때 여전히 `/api/predict`의 LLM 검색어 경로로 우회합니다. 저장 경로만
   규칙 기반(`/api/signup`)으로 옮겨진 상태라 두 경로의 계산 방식이 다릅니다.
5. **`fallback` 실제 감지** — 지금은 항상 `False`로 고정되어 있습니다.
6. **시세 밴드의 하한을 열지 결정** — `typespot.py`의 밴드는 양방향이라 비싼 동네뿐 아니라
   **싼 동네도 뺍니다**(중계2.3동 2.9억, 공릉1동 3.3억 등이 걸립니다). 예산이 적은 사용자에게
   저렴한 동네를 감추는 게 맞는지 따져볼 필요가 있습니다. `BAND_LOW = 0.65`를 0으로 두면
   상한만 걸립니다. 또 427개 중 **180개는 시세 데이터가 없어 그대로 통과**하므로 필터가
   절반만 걸린다는 점도 감안하세요.
7. **`services/engine.py` 끝부분 정리** — `find_best_facility_coords`와
   `PREF_TO_FACILITY_KEYWORD`가 `if __name__ == "__main__":` 스모크 체크 블록 뒤,
   들여쓰기 없이 이어져 있습니다. 동작은 하지만(모듈 최상위 코드라 문법 오류는 아님) 다음에
   이 파일을 손댈 때 다른 함수들과 나란히 위로 옮기는 게 좋습니다.
