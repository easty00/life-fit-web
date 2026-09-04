import { openReasonModal } from "./reason.js";

let map = null;
let currentMarkers = []; // 지도 위의 마커 및 뱃지를 관리하는 배열
let geocoder = null;    // 카카오 주소-좌표 변환 객체

// 조건별 검색 키워드 정의
const CONDITION_KEYWORDS = {
  "녹지": "공원",
  "안전": "경찰서",
  "교통": "지하철역",
  "상권": "대형마트",
  "의료": "종합병원",
  "교육": "도서관",
  "문화": "문화센터"
};

// 페이지 로드 시 카카오 지도 초기화
document.addEventListener('DOMContentLoaded', () => {
  initKakaoMap();
});

// 1. 카카오 지도 초기화 함수
function initKakaoMap() {
  const mapContainer = document.getElementById('map');
  if (!mapContainer) return;

  if (typeof kakao !== 'undefined' && kakao.maps) {
    kakao.maps.load(() => {
      const mapOption = {
        center: new kakao.maps.LatLng(37.5665, 126.9780), // 기본 중심 좌표 (서울시청)
        level: 7 // 지도 확대 레벨
      };

      map = new kakao.maps.Map(mapContainer, mapOption);

      // 카카오 주소->좌표 변환 서비스 객체 생성
      if (kakao.maps.services) {
        geocoder = new kakao.maps.services.Geocoder();
      }

      // 지도 오른쪽 상단 확대/축소 컨트롤러 추가
      const zoomControl = new kakao.maps.ZoomControl();
      map.addControl(zoomControl, kakao.maps.ControlPosition.RIGHT);

      console.log("✅ 카카오 지도 초기화 성공!");
    });
  } else {
    console.error("❌ 카카오 지도 SDK 로드 실패! index.html의 App Key를 확인해 주세요.");
  }
}


// ③ 지도 마커 : 카카오 지도에 TOP 5 마커 및 뱃지 그리기 (지오코딩 이용)
export function renderKakaoMapMarkers(regions, weights) {
  if (!map || !regions || regions.length === 0) return;

  // 기존에 있던 마커 전체 삭제
  currentMarkers.forEach(m => m.setMap(null));
  currentMarkers = [];

  const bounds = new kakao.maps.LatLngBounds();
  let processedCount = 0;

  regions.forEach((item) => {
    // 백엔드에 lat, lng가 이미 올바르게 존재하는 경우 바로 사용
    if (item.lat && item.lng && item.lat > 30) {
      const latLng = new kakao.maps.LatLng(item.lat, item.lng);
      addMarkerAndOverlay(item, latLng, bounds, weights);
      processedCount++;
      if (processedCount === regions.length) map.setBounds(bounds);
    } 
    // 좌표가 없거나 불안정한 경우 카카오 Geocoder로 주소 기반 검색 실행
    else if (geocoder) {
      geocoder.addressSearch(item.name, (result, status) => {
        if (status === kakao.maps.services.Status.OK) {
          const latLng = new kakao.maps.LatLng(result[0].y, result[0].x);
          addMarkerAndOverlay(item, latLng, bounds, weights);
        }
        processedCount++;
        if (processedCount === regions.length) {
          map.setBounds(bounds);
        }
      });
    }
  });
}


// 마커 및 오버레이 뱃지 추가 헬퍼 함수
function addMarkerAndOverlay(item, latLng, bounds, weights) {
  const marker = new kakao.maps.Marker({
    map: map,
    position: latLng,
    title: `${item.rank}위: ${item.name}`
  });

  // 핀을 누르면 추천 사유 패널이 열린다.
  kakao.maps.event.addListener(marker, "click", () => {
    openReasonModal(item, weights);
  });

  const overlayContent = `
    <div style="
      padding: 5px 12px;
      background: #111827;
      color: #ffffff;
      font-weight: 700;
      font-size: 13px;
      border-radius: 20px;
      border: 2px solid #3b82f6;
      box-shadow: 0 4px 10px rgba(0,0,0,0.3);
      white-space: nowrap;
    ">
      👑 ${item.rank}위 ${item.name}
    </div>
  `;

  const customOverlay = new kakao.maps.CustomOverlay({
    position: latLng,
    content: overlayContent,
    yAnchor: 2.2
  });

  customOverlay.setMap(map);

  currentMarkers.push(marker);
  currentMarkers.push(customOverlay);

  bounds.extend(latLng);
}


/** 목록에서 동네를 고르면 지도를 그 위치로 옮긴다 */
export function panToRegion(item) {
  if (!map) return;

  if (item.lat && item.lng) {
    map.panTo(new kakao.maps.LatLng(item.lat, item.lng));
  } else if (geocoder) {
    geocoder.addressSearch(item.name, (result, status) => {
      if (status === kakao.maps.services.Status.OK) {
        map.panTo(new kakao.maps.LatLng(result[0].y, result[0].x));
      }
    });
  }
}


/** 조건에 따라 로드뷰 시선을 해당 시설 방향으로 맞추는 함수 */
export function updateRoadviewByCondition(lat, lng, topCondition) {
  var targetKeyword = CONDITION_KEYWORDS[topCondition] || "공원";
  var currentPos = new kakao.maps.LatLng(lat, lng);

  var rvContainer = document.getElementById('roadview'); // 로드뷰 DOM
  if (!rvContainer) return;

  var rv = new kakao.maps.Roadview(rvContainer);
  var rc = new kakao.maps.RoadviewClient();

  rc.getNearestPanoId(currentPos, 100, function(panoId) {
    if (!panoId) return;
    rv.setPanoId(panoId, currentPos);

    var ps = new kakao.maps.services.Places();
    ps.keywordSearch(targetKeyword, function(data, status) {
      var angle = 0;
      if (status === kakao.maps.services.Status.OK && data.length > 0) {
        var facilityPos = new kakao.maps.LatLng(data[0].y, data[0].x);
        angle = calculateAngle(currentPos, facilityPos);
      }

      // 비동기 로딩 타이밍 문제를 잡기 위해 init 이벤트 리스너 내부에서 뷰포인트 조준
      kakao.maps.event.addListener(rv, 'init', function() {
        rv.setViewpoint({ pan: angle, tilt: 0, zoom: 0 });
      });
      
      rv.setViewpoint({ pan: angle, tilt: 0, zoom: 0 });
    }, { location: currentPos, radius: 1000 });
  });
}


// 두 좌표 사이의 각도를 구하는 헬퍼 함수
function calculateAngle(pos1, pos2) {
  var lat1 = pos1.getLat() * Math.PI / 180;
  var lon1 = pos1.getLng() * Math.PI / 180;
  var lat2 = pos2.getLat() * Math.PI / 180;
  var lon2 = pos2.getLng() * Math.PI / 180;

  var y = Math.sin(lon2 - lon1) * Math.cos(lat2);
  var x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(lon2 - lon1);
  var brng = Math.atan2(y, x) * 180 / Math.PI;
  
  return (brng + 360) % 360;
}