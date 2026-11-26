/*
# 건물 유형에 '아파트(apartment)' 추가

1. 설명
- `buildings.building_type` 체크 제약에 `apartment`(아파트) 값을 추가합니다.
- 기존 데이터는 변경되지 않습니다.

2. 수정 대상
- `buildings`: CHECK 제약 조건 교체 (기존 6개 유형 유지 + apartment 추가)

3. 보안
- 변경 없음 (RLS/정책 유지)
*/

ALTER TABLE buildings DROP CONSTRAINT IF EXISTS buildings_building_type_check;

ALTER TABLE buildings ADD CONSTRAINT buildings_building_type_check
CHECK (building_type IN ('oneroom', 'officetel', 'multiplex', 'rowhouse', 'commercial', 'apartment', 'other'));
