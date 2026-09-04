import { postRegion, postRegionExplain, postLike, deleteLike } from "../lib/api.js";
import { state, getAnonId } from "../lib/state.js";
import { escapeAndFormat, splitRegionName } from "../lib/format.js";

// ===== 추천 사유 패널 =====

// 서버는 한국어 지표명을 주고, 슬라이더는 영문 id 를 쓴다
const CRITERIA = ["녹지", "안전", "교통", "상권", "의료", "교육", "문화"];

const CRITERIA_EMOJI = {
  "녹지": "🌳", "안전": "🛡️", "교통": "🚇", "상권": "🏪",
  "의료": "🏥", "교육": "📚", "문화": "🎨",
};


// 모달 껍데기
let modalEl = null;

function ensureModal() {
  if (modalEl) return modalEl;

  modalEl = document.createElement("div");
  modalEl.className = "reason-backdrop";
  modalEl.innerHTML = `
    <div class="reason-modal" role="dialog" aria-modal="true">
      <button class="reason-close" aria-label="닫기">&times;</button>
      <div class="reason-body"></div>
    </div>`;
  document.body.appendChild(modalEl);

  // 배경(어두운 영역)을 클릭하면 닫힘. 카드 안쪽 클릭은 무시
  modalEl.addEventListener("click", (e) => {
    if (e.target === modalEl) closeReasonModal();
  });
  modalEl.querySelector(".reason-close").addEventListener("click", closeReasonModal);

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeReasonModal();
  });

  return modalEl;
}


export function openReasonModal(item, weights) {
  const el = ensureModal();
  el.querySelector(".reason-body").innerHTML = buildReasonCard(item, weights);
  el.classList.add("is-open");
  document.body.style.overflow = "hidden";     // 뒤 화면 스크롤 잠금
  el.querySelector(".reason-close").focus();

  bindReasonTabs(el, item, weights);
  bindLikeButton(el, item);

  // 카드가 화면에 붙은 뒤에 그려야 canvas 크기가 잡힌다
  drawRadar(buildRows(item, weights));

  // 막대는 이미 있는 데이터로 즉시 보여 주고,
  // 시설 정보/LLM 설명은 서버 응답이 오는 대로 나중에 채운다
  loadFacilities(item.name);
  loadRegionExplain(item, weights);
}


/** 시설 정보를 받아 카드에 채운다 */
async function loadFacilities(fullName) {
  const box = document.getElementById("rcFacility");
  if (!box) return;

  const { gu, dong } = splitRegionName(fullName);

  try {
    const data = await postRegion(gu, dong);
    box.innerHTML = buildFacilityHtml(data);
  } catch (err) {
    console.error("[reason] 시설 정보 실패", err);
    // 빈칸으로 두면 "실패"와 "원래 정보가 없음"을 구분할 수 없다.
    // 레이더·점수표는 이미 보이므로 화면을 망치지 않는 선에서 한 줄만 남긴다
    box.innerHTML = `<div class="rc-empty">이 동네 정보를 불러오지 못했어요.</div>`;
  }     // try/catch 닫기
} 


/** 동네 하나에 대한 LLM 설명을 받아 채운다 */
async function loadRegionExplain(item, weights) {
  const box = document.getElementById("rcLlm");
  if (!box) return;

  const { gu, dong } = splitRegionName(item.name);

  box.innerHTML = `<div class="rc-loading">이 동네가 왜 맞는지 정리하는 중...</div>`;

  try {
    const data = await postRegionExplain(
      gu, dong, state.lastQuery, weights, item.scores, state.lastHousing);
    if (!data.explanation) { box.innerHTML = ""; return; }

    box.innerHTML = `
      <div class="rc-fac-head">💬 이 동네를 고른 이유</div>
      <div class="rc-llm-body">${escapeAndFormat(data.explanation)}</div>`;

  } catch (err) {
    console.error("[reason] 동네 설명 실패", err);
    box.innerHTML = `<div class="rc-empty">추천 사유를 불러오지 못했어요.</div>`;
  }     // try/catch 닫기
}   


function closeReasonModal() {
  if (!modalEl) return;
  modalEl.classList.remove("is-open");
  document.body.style.overflow = "";
  roadviewInstance = null;     // 다음에 열릴 모달에서 로드뷰가 다시 초기화되도록
}


/** 좋아요 버튼 클릭에 맞춰 추가/취소를 보낸다 */
function bindLikeButton(el, item) {
  const btn = el.querySelector("#rcLike");
  if (!btn) return;

  const { gu, dong } = splitRegionName(item.name);
  let liked = false;
  btn.textContent = "❤";

  btn.addEventListener("click", async () => {
    try {
      if (liked) {
        await deleteLike(getAnonId(), gu, dong);
        btn.textContent = "🖤";
      } else {
        await postLike(getAnonId(), gu, dong);
        btn.textContent = "❤️";
      }
      liked = !liked;
    } catch (err) {
      console.error(err);
    }
  });
}


/** 가장 점수가 높은 조건 카테고리를 찾아 반환한다 */
function getTopCondition(weights) {
  let topCondition = "녹지";
  let maxVal = -1;
  if (!weights) return topCondition;

  for (const [key, val] of Object.entries(weights)) {
    if (val > maxVal) {
      maxVal = val;
      topCondition = key;
    }
  }
  return topCondition;
}


/** 탭 버튼 클릭에 맞춰 패널을 바꿔 보여준다 */
function bindReasonTabs(el, item, weights) {
  el.querySelectorAll(".rc-tab-head").forEach((head) => {
    head.addEventListener("click", () => {
      const name = head.dataset.tab;

      el.querySelectorAll(".rc-tab-head")
        .forEach((h) => h.classList.toggle("is-active", h === head));
      el.querySelectorAll(".rc-tab-panel")
        .forEach((p) => p.classList.toggle("is-active", p.dataset.tabPanel === name));

      if (name === "roadview") {
        initRoadview(item, weights);
      }
    });
  });
}


let roadviewInstance = null;

/** 제일 우선시된 조건(녹지=공원, 의료=병원 등)의 시설 위치를 찾아 로드뷰를 띄운다 */
function initRoadview(item, weights) {
  const container = document.getElementById("rcRoadview");
  if (!container || typeof kakao === "undefined") return;

  const topCond = getTopCondition(weights);
  const { dong } = splitRegionName(item.name);

  // 조건별 검색 키워드 매핑
  const categoryMap = {
    "녹지": "공원",
    "의료": "병원",
    "교통": "지하철역",
    "상권": "마트",
    "교육": "학교",
    "문화": "문화시설",
    "안전": "파출소"
  };

  const targetKeyword = `${dong} ${categoryMap[topCond] || "공원"}`;
  const ps = new kakao.maps.services.Places();

  // 동네 이름 + 대표 시설 검색 (예: "사당동 공원")
  ps.keywordSearch(targetKeyword, (data, status) => {
    let targetLat = item.lat;
    let targetLng = item.lng;

    // 해당 동네에 조건 관련 시설이 검색되면 그 위치 좌표로 교체
    if (status === kakao.maps.services.Status.OK && data.length > 0) {
      targetLat = parseFloat(data[0].y);
      targetLng = parseFloat(data[0].x);
    }

    const position = new kakao.maps.LatLng(targetLat, targetLng);
    roadviewInstance = new kakao.maps.Roadview(container);
    const client = new kakao.maps.RoadviewClient();

    // 시설 좌표 기준 반경 100m 내 가장 가까운 로드뷰 파노라마 조회
    client.getNearestPanoId(position, 100, (panoId) => {
      if (!panoId) {
        container.innerHTML = `<div class='rc-empty'>${dong} 주변 ${topCond} 관련 로드뷰를 찾지 못했어요.</div>`;
        return;
      }
      roadviewInstance.setPanoId(panoId, position);
      setTimeout(() => {
        if (roadviewInstance) roadviewInstance.relayout();
      }, 150);
    });
  });
}


/** 지표별 판단을 계산한다. 카드와 레이더 차트가 같은 값을 쓴다 */
function buildRows(item, weights) {
  return CRITERIA.map((key) => {
    const want = Math.round(weights?.[key] ?? 3);
    const pct = item.scores?.[key] ?? 50;
    const got = Math.max(1, Math.min(5, Math.ceil(pct / 20)));

    const gap = got - want;
    let matchState, word;
    if (gap >= 1)       { matchState = "over";  word = "넉넉해요"; }
    else if (gap === 0) { matchState = "match"; word = "딱 맞아요"; }
    else                { matchState = "under"; word = "조금 아쉬워요"; }

    const dots = [1, 2, 3, 4, 5]
      .map((n) => `<i class="${n <= got ? "on" : ""}"></i>`)
      .join("");

    const pctText = pct >= 70 ? `상위 ${100 - Math.round(pct)}%` : "";

    return { key, want, got, pct, gap, matchState, word, dots, pctText };
  });
}


function buildReasonCard(item, weights) {
  const rows = buildRows(item, weights);
  
  const short = rows.filter((r) => r.gap < 0);
  const strong = rows
    .filter((r) => r.gap > 0)
    .sort((a, b) => (b.gap - a.gap) || (b.want - a.want) || (b.pct - a.pct));

  const headline = short.length === 0
    ? "원하신 조건을 모두 충족하는 지역이에요 👍"
    : `${short.map((r) => r.key).join("·")}만 조금 아쉽고, 나머지는 잘 맞아요`;

  const sub = strong.length
    ? `특히 <b>${strong.slice(0, 2).map((r) => CRITERIA_EMOJI[r.key] + " " + r.key).join(", ")}</b> 항목이 기대하신 수준 이상이에요.`
    : "요청하신 수준에 고르게 맞는 지역이에요.";

  const rowsHtml = rows.map((r) => `
    <div class="rc-row">
      <div class="rc-row-name">${CRITERIA_EMOJI[r.key]} ${r.key}</div>
      <div class="rc-dots ${r.matchState}">${r.dots}</div>
      <div class="rc-word ${r.matchState}">${r.word}</div>
      <div class="rc-pct">${r.pctText}</div>
    </div>`).join("");

  return `
    <div class="reason-card">
      <div class="rc-eyebrow">${item.rank}순위 추천 지역</div>
      <div class="rc-head">
        <div class="rc-name">${item.name.replace("서울특별시 ", "")}</div>
        <button class="rc-like" id="rcLike" aria-label="좋아요">🤍</button>
        <div class="rc-score">${Math.round(item.score ?? 0)}<span>MATCH</span></div>
      </div>
      <div class="rc-reason">
        <div class="rc-headline">${headline}</div>
        ${sub ? `<div class="rc-sub">${sub}</div>` : ""}
      </div>

      <div class="rc-chart"><canvas id="rcRadar"></canvas></div>

      <div class="rc-llm" id="rcLlm"></div>

      <div class="rc-tabs">
        <div class="rc-tab-heads">
          <button class="rc-tab-head is-active" data-tab="score">5점 점수표</button>
          <button class="rc-tab-head" data-tab="living">생활 여건</button>
          <button class="rc-tab-head" data-tab="price">주변 시세</button>
          <button class="rc-tab-head" data-tab="roadview">로드뷰</button>
        </div>

        <div class="rc-tab-panel is-active" data-tab-panel="score">
          <div class="rc-rows">${rowsHtml}</div>
        </div>

        <div class="rc-tab-panel" data-tab-panel="living" id="rcFacility">
          <div class="rc-loading">이 동네를 살펴보는 중...</div>
        </div>

        <div class="rc-tab-panel" data-tab-panel="price">
          ${buildPriceHtml(item)}
        </div>

        <div class="rc-tab-panel" data-tab-panel="roadview">
          <div id="rcRoadview" class="rc-roadview"></div>
        </div>
      </div>

      <div class="rc-source">서울 427개 행정동 공공데이터 기준 백분위</div>

    </div>`;
}


function fmtWon(man) {
  if (man == null) return null;
  if (man >= 10000) {
    const eok = Math.floor(man / 10000);
    const rest = Math.round(man % 10000);
    return rest ? `${eok}억 ${rest.toLocaleString()}만원` : `${eok}억원`;
  }
  return `${Math.round(man).toLocaleString()}만원`;
}


function buildPriceHtml(item) {
  const p = item.price;
  if (!p) {
    return `<div class="rc-empty">건물유형·거래유형·희망 가격을 고르면 이 동네 시세를 볼 수 있어요.</div>`;
  }

  const rows = p.거래유형 === "월세"
    ? [["보증금", fmtWon(p.보증금)], ["월 임대료", fmtWon(p.예산)]]
    : [[p.거래유형 === "매매" ? "매매가" : "전세 보증금", fmtWon(p.예산)]];

  if (p.금액_25 != null && p.금액_75 != null) {
    rows.push(["분포(25~75%)", `${fmtWon(p.금액_25)} ~ ${fmtWon(p.금액_75)}`]);
  }

  const rowsHtml = rows
    .filter(([, value]) => value != null)
    .map(([label, value]) => `
      <div class="rc-extra-row">
        <span class="rc-extra-label">${label}</span>
        <span class="rc-extra-value">${value}</span>
      </div>`)
    .join("");

  const fitNote = p.일치도 != null
    ? `<div class="rc-fac-names">희망 가격과의 일치도 ${p.일치도}점</div>`
    : "";

  const sourceHtml = p.거래건수 != null
    ? `<div class="rc-fac-names">거래 ${p.거래건수}건 · 신뢰등급 ${p.신뢰등급} · 출처: ${p.출처}</div>`
    : "";

  return `
    <div class="rc-fac-head">${p.건물유형} · ${p.거래유형} 시세</div>
    <div class="rc-extras">${rowsHtml}</div>
    ${fitNote}
    ${sourceHtml}`;
}


let radarChart = null;

function drawRadar(rows) {
  const canvas = document.getElementById("rcRadar");
  if (!canvas || typeof Chart === "undefined") return;

  if (radarChart) radarChart.destroy();

  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();

  const accent = v("--accent");
  const text = v("--text");
  const muted = v("--text-muted");
  const line = v("--line-strong");

  radarChart = new Chart(canvas.getContext("2d"), {
    type: "radar",
    data: {
      labels: rows.map((r) => r.key),
      datasets: [
        {
          label: "이 동네",
          data: rows.map((r) => r.got),
          borderColor: accent,
          backgroundColor: hexToRgba(accent, 0.18),
          pointBackgroundColor: accent,
          pointRadius: 3,
          borderWidth: 2,
        },
        {
          label: "원하신 수준",
          data: rows.map((r) => r.want),
          borderColor: muted,
          backgroundColor: "transparent",
          borderDash: [4, 4],
          pointRadius: 0,
          borderWidth: 1.5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        r: {
          min: 0,
          max: 5,
          angleLines: { color: line },
          grid: { color: line },
          pointLabels: { color: text, font: { size: 11.5, weight: "600" } },
          ticks: { display: false, stepSize: 1 },
        },
      },
      plugins: {
        legend: {
          labels: { color: muted, boxWidth: 12, font: { size: 11 } },
        },
      },
    },
  });
}


function hexToRgba(hex, alpha) {
  const h = hex.replace("#", "");
  if (h.length !== 6) return hex;
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const FACILITY_EMOJI = {
  "문화시설": "🎨", "의료기관": "🏥", "학원": "📚",
  "공원": "🌳", "점포": "🏪",
};


function buildFacilityHtml(data) {
  const counts = data.counts || {};
  const items = data.items || {};
  const extras = data.extras || {};

  const parts = [];

  if (Object.keys(counts).length) {
    const summary = Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .map(([k, n]) => `${FACILITY_EMOJI[k] || ""} ${k} ${n.toLocaleString()}곳`)
      .join(" · ");

    const topKind = Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0];
    const names = (items[topKind] || []).slice(0, 4).map((i) => i.name).join(", ");

    parts.push(`
      <div class="rc-fac-head">이 동네에 있는 것</div>
      <div class="rc-fac-summary">${summary}</div>
      ${names ? `<div class="rc-fac-names">${topKind} · ${names} 등</div>` : ""}`);
  }

  const lines = buildExtraLines(extras);
  if (lines.length) {
    parts.push(`
      <div class="rc-fac-head" style="margin-top:14px;">이 동네 생활 여건</div>
      <div class="rc-extras">${lines.join("")}</div>`);
  }

  return parts.join("");
}


function buildExtraLines(e) {
  const lines = [];
  const row = (label, value, note) => `
    <div class="rc-extra-row">
      <span class="rc-extra-label">${label}</span>
      <span class="rc-extra-value">${value}</span>
      ${note ? `<span class="rc-extra-note">${note}</span>` : ""}
    </div>`;

  if (e.거주안정성_점수 != null) {
    const v = Math.round(e.거주안정성_점수);
    const note = v >= 70 ? "주민 교체가 적은 편이에요"
               : v >= 40 ? "평균 수준이에요"
                         : "주민 이동이 잦은 편이에요";
    lines.push(row("🏘️ 거주 안정성", `${v}점`, note));
  }

  if (e.평균가구원수 != null) {
    const one = e["1인_비율"] != null ? ` · 1인 가구 ${Math.round(e["1인_비율"])}%` : "";
    lines.push(row("👥 가구 구성", `평균 ${e.평균가구원수}명${one}`, ""));
  }

  if (e.보행편의_백분위 != null) {
    lines.push(row("🚶 보행 편의",
      `상위 ${100 - e.보행편의_백분위}%`,
      "걷다가 쓰레기를 버릴 곳을 찾기 쉬워요"));
  }

  if (e.지하철역_수) {
    lines.push(row("🚉 지하철역", `${e.지하철역_수}개`, ""));
  }

  if (e.소음_주간_구 != null) {
    lines.push(row("🔊 소음", `주간 ${Math.round(e.소음_주간_구)}dB`, "자치구 평균"));
  }

  if (e.초미세먼지_구 != null) {
    lines.push(row("🌫️ 초미세먼지", `${e.초미세먼지_구.toFixed(1)}㎍/㎥`, "자치구 평균"));
  }

  return lines;
}