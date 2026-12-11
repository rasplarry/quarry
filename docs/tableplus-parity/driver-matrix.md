# 드라이버와 엔진별 기능 명세

첨부 DMG에는 연결 폼 NIB 23개가 있다. 일부 선택지는 연결 폼이나 프로토콜을 공유한다. SingleStore는 MySQL 계열 폼과 별도 방언으로 문서에 표시된다. MongoDB 구버전과 ClickHouse HTTP는 별도 프레임워크도 포함된다. 아래 표의 설정은 바이너리 인벤토리, 릴리스 노트와 공개 문서를 근거로 한다. 오류 문구와 인증 조합은 해당 버전의 실제 인스턴스에서 확정한다. [드라이버 목록](https://tableplus.com/docs/overview) · [연결 설정](https://tableplus.com/docs/gui-tools/manage-connections) · [REA 분석 근거](rea-evidence.md)

| 엔진 또는 방언 | 진입점과 필수 검증 | Quarry 단계 |
| --- | --- | --- |
| PostgreSQL | DB/스키마 목록, 타입·제약·인덱스·권한·프로세스, SQL/트랜잭션 취소, SSH+TLS, 쿼리 및 DDL, ERD, Sync/덤프·복원 및 예약 | 기존 동작 보존 후 확장 |
| SQLite | 로컬 `.sqlite`, `.sqlite3`, `.db` 열기, 디렉터리의 DB 탐색, 파일 생성 및 삭제 확인, 로컬 쿼리·읽기·저장. 기존 FK/CHECK는 해당 버전 엔진 제약을 표시 | 1차 확장 |
| DuckDB | 로컬/메모리 데이터와 `.duckdb`/`.ddb` 열기, 데이터·스키마·SQL, 기존 제약 읽기, Parquet 파일 열기 및 별도 편집 정책 | 1차 확장 |
| MySQL | TLS·SSH, 구/신규 서버 인증, 스키마·권한·`KILL QUERY`, 트리거·복제·덤프, import의 upsert/replace를 실제 버전에 따라 구분 | 1차 확장 |
| MariaDB | 독립 TLS 모드, DB/권한/트리거/프로세스, MariaDB 도구 및 서버 버전, Sync·스케줄·데이터 편집 | 1차 확장 |
| SingleStore | MySQL 폼에서 방언 선택. TLS·연결·탐색·편집·SQL 검증 후 지원 DDL 및 도구 표기 | MySQL 호환 검증 |
| CockroachDB | 연결·클러스터·TLS, PostgreSQL 계열 메타데이터와 CHECK/FK, 트랜잭션 및 재시도 오류를 실제 서버에서 검증 | PostgreSQL 계열 확장 |
| Amazon Redshift | 별도 폼·자격증명, SQL·카탈로그·구체화 뷰·프로세스·트리거 지원 범위 확인. PostgreSQL 관리 기능은 각각 검증 | PostgreSQL 계열 확장 |
| Greenplum | 별도 폼, Greenplum 구문과 카탈로그, CHECK/FK·프로세스 권한과 테이블 종류 확인 | PostgreSQL 계열 확장 |
| Vertica | 별도 폼, 스키마·SQL·데이터·제약과 객체 관계, 세션/권한 지원 여부 확인 | 개별 검증 |
| SQL Server | 인증 종류와 Entra Token Only, TLS·SSH·DB 선택, SQL 배치·메타데이터·제약·프로세스. 세션 종료 및 롤백 효과를 구분 | 개별 검증 |
| Oracle | 호스트·서비스/SID 입력, 타입·스키마·SQL·CHECK·사용자 권한 조회 범위를 검증 | 개별 검증 |
| ClickHouse | 네이티브/HTTP 연결 경로, SSH가 지원되는 경로, 엔진·파티션·컬럼 순서·SQL과 업데이트 가능 범위를 검증 | 개별 검증 |
| Snowflake | 비밀번호·Duo·키 쌍·SSO·Okta·OAuth·PAT, 웨어하우스/역할/DB 선택, 카탈로그·읽기/쓰기 권한·SQL | 클라우드 인증 검증 |
| BigQuery | 서비스 계정 또는 ADC, 프로젝트·데이터셋·impersonation, SSH 비지원, 쿼리·결과·비용을 유발하는 조회 범위 확인 | 클라우드 인증 검증 |
| Amazon Athena | 리전·AWS 액세스 키 또는 프로필/지원 SSO, 워크그룹·카탈로그·S3 출력, SSH 비지원. 그리드 읽기 전용, 자동 `COUNT` 생략 | 클라우드 인증 검증 |
| InfluxDB 3 | URL·DB·토큰·TLS, tag/field/time 표시, Core/Enterprise SQL, 그리드 읽기 전용 | 개별 검증 |
| Cassandra | 클러스터·keyspace·CQL·파티션/클러스터 키, 카탈로그와 materialized view 능력, 편집 가능한 조건/제약 확인 | 개별 검증 |
| MongoDB | 기본 엔진과 3.6/4.0 구버전 방언, 컬렉션·쿼리/셸 모드, BSON·문서 JSON/Tree, 키 추가·제거·저장 | 문서형 검증 |
| Elasticsearch | HTTP/TLS 및 원 호스트 보존 SSH, 인덱스·문서·JSON/Tree, 검색 및 편집 범위 확인 | 문서형 검증 |
| DynamoDB | 계정·리전·자격증명, 테이블·키 스키마와 페이지 토큰, JSON/Tree 및 데이터 변경 범위 확인 | 문서형 검증 |
| Redis | 통상 연결 및 Sentinel 주소 목록, 마스터/인증 확인, 키 종류·만료·JSON/Tree, 명령 결과와 편집 동작 | 키/값형 검증 |
| libSQL/Turso | libSQL 프로토콜/토큰·SSH, 원격과 로컬 여부, SQLite 계열 메타데이터 및 기존 제약 읽기 | 클라우드 인증 검증 |
| Cloudflare D1 | 계정·DB 식별자·토큰, SQLite 계열 SQL 및 기존 제약 읽기, 권한 거절/조건부 기능 확인 | 클라우드 인증 검증 |

SQL 편집기의 프로토콜과 GUI 기능 노출은 각각 검증한다. 예를 들어 PostgreSQL 구문을 사용하는 엔진이라도 테이블 권한 편집이나 서버 동기화가 가능하다는 의미가 생기지 않는다. 운영 도구, 객체 종류, 문서형 타입과 결과 페이징은 해당 드라이버의 기능으로 제공한다. [연결 설정](https://tableplus.com/docs/gui-tools/manage-connections) · [릴리스 노트](https://tableplus.com/osx/changelog)

## 공개 문서에 명시된 엔진 차이

| 기능 | 알려진 동작과 테스트 범위 |
| --- | --- |
| 프로세스 목록 | PostgreSQL/Greenplum/Redshift에서는 쿼리 취소와 연결 유지를 확인한다. MySQL/MariaDB는 `KILL QUERY` 후 연결을 유지한다. SQL Server는 세션 종료와 열린 트랜잭션 롤백을 확인한다. [Process List](https://tableplus.com/docs/gui-tools/process-list) |
| 사용자·권한 | PostgreSQL의 role과 스키마·테이블·열 권한, MySQL/MariaDB의 `user@host`, 글로벌·DB 권한 및 자원 제한을 검증한다. [User Management](https://tableplus.com/docs/gui-tools/user-management) |
| DB 관리 | SQLite는 이웃 파일 검색·생성·삭제를 검증한다. MySQL/MariaDB/Redis/Cassandra에서 이름 변경을 제공하지 않는 상태, 현재 열린 DB의 삭제·이름 변경 동작을 검증한다. [Database](https://tableplus.com/docs/gui-tools/database) |
| 제약·인덱스 | CHECK 편집은 PostgreSQL·CockroachDB·Greenplum·Vertica·지원 버전 MySQL/MariaDB·SQL Server·Oracle·ClickHouse에서 각각 확인한다. SQLite·libSQL·D1·DuckDB의 기존 제약에는 읽기 범위를 확인한다. Redis/Cassandra/Snowflake/BigQuery/ClickHouse/Elasticsearch는 문서상 인덱스 탭을 제공하지 않는다. [Constraints](https://tableplus.com/docs/gui-tools/working-with-table/constraint) · [Indexes](https://tableplus.com/docs/gui-tools/working-with-table/index) |
| 트리거 및 뷰 | 트리거 편집은 MySQL·MariaDB·PostgreSQL·Redshift, 새 구체화 뷰는 PostgreSQL·Redshift·Cassandra에서 검증한다. 기존 뷰 DDL의 읽기·복사·지원 편집 범위를 확인한다. [Triggers](https://tableplus.com/docs/gui-tools/working-with-table/trigger) · [Views](https://tableplus.com/docs/gui-tools/database-objects/view) |
| JSON/Tree | MongoDB·Elasticsearch·DynamoDB·Redis에서 현재 페이지와 적용 필터, 값 검증, pending 변경을 확인한다. 공급사 문서상 키 추가/제거는 MongoDB에서만 제공한다. [JSON and Tree](https://tableplus.com/docs/gui-tools/working-with-table/json-and-tree) |
| ERD | 첨부 `mcp-guide-diagram.md`에 FK 선 지원은 MySQL·MariaDB·PostgreSQL 계열·SQL Server·SQLite·DuckDB·libSQL·D1으로 기록돼 있다. ClickHouse·Oracle·BigQuery·Snowflake·Cassandra·DynamoDB는 문서상 관계 선 없는 객체 표시를 제공한다. [번들 근거 R8](rea-evidence.md#번들-가이드) |
| 동기화 | PostgreSQL→PostgreSQL, MySQL→MySQL, MariaDB→MariaDB와 각각 폴더를 한쪽에 사용하는 경로. 원격 실행 도구 또는 로컬 도구·터널을 실환경에서 확인한다. PostgreSQL의 입력과 대상 최소 버전, MySQL/MariaDB 사전 백업 설정은 공급사 문서를 따라 별도로 검증한다. [Sync Database](https://tableplus.com/docs/gui-tools/sync-database) |

각 드라이버의 완료 기록에는 `engine`, `dialect`, `serverVersion`, 인증 모드, 통과한 기능 ID, 서버 권한에 따라 숨긴 기능과 미검증 기능을 적는다. PostgreSQL 외 엔진의 Quarry 런타임 지원은 조사 시작 시점에 없었다. `DbConnectionConfig.type`은 타입 표기이며, 실제 지원의 기준은 `src/server.ts`의 연결 구현과 각 드라이버 수용 검사다.
