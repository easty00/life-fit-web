"""
추천 엔진(life-fit-embed) 호출부.

이 파일만 엔진 저장소를 안다. 다른 파일은 몰라도 된다.
엔진을 바꾸더라도 여기만 고치면 된다 —
조원이 만든 다른 엔진을 붙일 때도 이 파일의 import 두 줄만 바꾸면 된다.
"""

import os
import sys

# 추천 엔진은 형제 폴더에 있다.
#   life-fit/
#   ├── life-fit-embed/   ← 두뇌
#   └── life-fit-web/     ← 여기
BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EMBED_DIR = os.path.abspath(os.path.join(BASE_DIR, '..', 'life-fit-embed'))
sys.path.insert(0, EMBED_DIR)

from app.features.pipeline_api import search, recommend_by_weights
from app.core.db import facilities, facility_counts, region_extras
from app.features.region_explain import region_explain_cached
from app.features.chat import chat as chat_engine

print("✅ LLM 파이프라인 연결 성공!")


# 프론트는 영문 키, 엔진은 한국어 지표명을 쓴다.
# 경계에서 한 번만 변환한다
KEY_MAP = {
    'greenery': '녹지',
    'safety': '안전',
    'transport': '교통',
    'commercial': '상권',
    'medical': '의료',
    'education': '교육',
    'culture': '문화',
}


def to_korean_weights(user_prefs):
    """프론트의 영문 슬라이더 값을 한국어 가중치 딕셔너리로 바꾼다."""
    weights = {}
    for eng, kor in KEY_MAP.items():
        try:
            weights[kor] = float(user_prefs.get(eng, 3))
        except (ValueError, TypeError):
            weights[kor] = 3.0
    return weights


def to_housing(prefs):
    """화면의 건물유형·거래유형·예산 슬라이더를 엔진의 housing 형태로 바꾼다.

    건물유형 드롭다운에서 "건물·거래유형 고려안함"(값 "ANY")을 고르면 가격 조건
    없이 추천한다 — 이때는 엔진이 시세를 8번째 신호로 얹어 "저렴한 동네를 살짝
    우대"하는 기본 동작으로 넘어간다(recommend_by_weights 의 housing=None 분기).
    """
    bldg = prefs.get("bldgType")
    deal = prefs.get("dealType")
    if not bldg or bldg == "ANY" or not deal:
        return None

    if deal == "매매":
        예산 = prefs.get("salePrice")
    elif deal == "전세":
        예산 = prefs.get("jeonseDeposit")
    else:  # 월세
        예산 = prefs.get("wolseRent")

    if not 예산:
        return None

    targets = {"예산": 예산}
    if deal == "월세" and prefs.get("wolseDeposit"):
        targets["보증금"] = prefs["wolseDeposit"]

    return {"건물유형": bldg, "거래유형": deal, "targets": targets}


def get_regions(user_prefs):
    query = (user_prefs.get('query') or '').strip()
    housing = to_housing(user_prefs)

    if query:
        # 화면에서 이미 명시적으로 고른 조건이, 검색어 문장에서 애매하게 뽑아낸
        # 조건보다 신뢰도가 높다고 보고 housing_override 로 우선한다
        result = search(query, top_k=5, housing_override=housing)
        weights = result["weights"]
        regions = result["regions"]
        explanation = result["explanation"]
    else:
        weights = to_korean_weights(user_prefs)
        regions = recommend_by_weights(weights, top_k=5, housing=housing)
        explanation = ""

    return weights, regions, explanation


def get_facilities(gu, dong, limit=5):
    """행정동 하나의 시설 정보를 돌려준다. 지도 핀을 눌렀을 때 쓴다."""
    return {
        "counts": facility_counts(gu, dong),
        "items": facilities(gu, dong, limit=limit),
        "extras": region_extras(gu, dong),
    }


def get_region_explain(gu, dong, query="", weights=None, scores=None):
    """동네 하나에 대한 LLM 설명을 만든다. 지도 핀을 눌렀을 때 쓴다."""
    return region_explain_cached(gu, dong, query, weights, scores)


def get_chat_answer(question, regions=None, weights=None, history=None):
    """추천 결과에 대한 후속 질문에 답한다."""
    return chat_engine(question, regions=regions, weights=weights, history=history)


if __name__ == "__main__":
    w, r, e = get_regions({"query": "애들 학원 보내기 좋은 곳"})
    print(w)
    for x in r:
        print(f"   {x['name']} {x['total']}")
    print(e[:120])
    print()
    print(get_facilities("노원구", "중계1동")["counts"])
    
    # 선호 지표별로 매칭할 시설 카테고리 또는 이름 키워드 정의
PREF_TO_FACILITY_KEYWORD = {
    '녹지': ['공원', '근린공원', '어린이공원', '숲'],
    '교통': ['지하철', '역', '환승센터', '버스터미널'],
    '의료': ['병원', '종합병원', '의원', '보건소'],
    '교육': ['학교', '고등학교', '중학교', '초등학교', '학원'],
    '문화': ['도서관', '문화센터', '박물관', '미술관', '공연장'],
    '상권': ['백화점', '마트', '쇼핑몰', '시장'],
    '안전': ['파출소', '경찰서', '119안전센터', '소방서']
}

def find_best_facility_coords(gu, dong, top_pref_kor):
    """해당 동의 시설 중에서 사용자 선호도(top_pref_kor)에 가장 잘 맞는 시설의 좌표를 찾는다."""
    keywords = PREF_TO_FACILITY_KEYWORD.get(top_pref_kor, [])
    if not keywords:
        return None, None

    try:
        items = facilities(gu, dong, limit=20)
        if not items:
            return None, None
            
        for item in items:
            # item이 문자열일 경우와 딕셔너리일 경우를 모두 안전하게 처리
            if isinstance(item, str):
                name = item
                category = ""
                lat, lng = None, None
            elif isinstance(item, dict):
                name = item.get('name', '') or ''
                category = item.get('category', '') or ''
                lat = item.get('lat') or item.get('latitude')
                lng = item.get('lng') or item.get('longitude')
            else:
                continue
            
            # 시설 이름이나 카테고리에 키워드가 포함되어 있는지 확인
            for kw in keywords:
                if kw in name or kw in category:
                    if lat and lng:
                        try:
                            return float(lat), float(lng)
                        except (ValueError, TypeError):
                            continue
    except Exception as e:
        print(f"시설 좌표 조회 중 오류 발생: {e}")
        
    return None, None