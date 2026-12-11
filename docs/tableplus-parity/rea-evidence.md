# TablePlus 빌드 854의 REA 분석 근거

분석 날짜는 2026-12-11 KST다. 로컬에 설치된 TablePlus 7.1.8과 별개로, 사용자가 첨부한 `TablePlus.dmg`를 기준으로 트레이스했다. REA CLI 6.10.1로 첨부 DMG를 읽고, 그 안의 `TablePlus.app`을 읽기 전용 마운트에서 선택해 `Info.plist`, Mach-O, 인터페이스 연결, Objective-C 디스패치 메타데이터를 확인했다.

| 대상 | 식별값 |
| --- | --- |
| DMG SHA-256 | `8790066628bf7c80c177174f302805f94397a71109b066cb253d80b4badee744` |
| 앱 | `com.tinyapp.TablePlus` · `27.4.0` · 빌드 `854` · macOS 12.0 이상 |
| 메인 실행 파일 SHA-256 | `4cb219d1809657637e3c61163d9ac0b698289e3abf86a7078b11a9dad2e9e1c5` |
| 바이너리 대상 | Universal Mach-O `arm64` 및 `x86_64`. 디스패치 메타데이터는 `arm64` 기준 |

DMG SHA-256은 공식 27.4.0 릴리스의 값과 동일하다. 해당 릴리스가 명시한 항목은 Diagram AI 채팅, Diagram 로딩 개선, `WHERE` 없는 `UPDATE`·`DELETE` 경고, Sync SSH 압축, MCP의 Diagram·Metrics Board 지원이다. [공식 릴리스 노트 D0](https://tableplus.com/osx/changelog)

## REA 원본 기록

| 근거 | 확인 결과 | Evidence ID |
| --- | --- | --- |
| DMG 검사 | 아카이브 조회 범위 완료. 발생 기록은 파일 379개, 디렉터리 213개, 심볼릭 링크 91개다. 매니페스트 `agm_860a19e9a40f0ae884c9a5fd5c3ec2c56863728a8884356506cdd17e4f4ebc17` | `ev_1ea083047db84329b2ec5dbf50b3f08de8457dbe758a34f7be0333ab2c89d82d` |
| DMG 인벤토리 | 앱, 연결 양식 NIB 23개, DB 및 SSH 프레임워크, PostgreSQL/MySQL dump/restore, MCP 실행 파일과 번들 가이드 | `ev_1318e1b978af3b4ccc9db18f861a2b07602ddb50a5842930ccb50cf54ffa725e` |
| Info.plist | 버전·빌드·최소 OS, 문서 유형, 등록 URL 스킴 | `ev_956ae62d5b5edb17ccee246a7c0208c1376d19dfdff80954455540008f7a1d56` |
| Mach-O | 아키텍처 두 개, arm64 UUID `808C078F-EC7F-3352-A589-90EA197CC396`. import/export 목록은 비포괄 범위 | `ev_456312f15f7bb4075991b07a6626dd8eeb4fe38d15669379a9e8cc10fe53695b` |
| 전체 앱에서 UI 1차 조회 | 64개 문서 한도에서 읽은 결과. 경로 순서상 후반 NIB는 아래 표본 조회로 보완 | `ev_9e59fb528c51c6b7fb300a23cec49c66747a751e2e0b258b8e7b097946d86f19` |
| 선정한 UI NIB 조회 | 파일별 SHA-256이 동일한 사본 49개. 그래프 노드 6,634개, 엣지 3,991개, 이 중 `target_action` 1,899개. 그래프는 `truncated: true`이고 관계와 계층의 전체 목록은 미확정 | `ev_db7bb420c678923c132e4ca47a5d5081849e8abb0a7076e345cb718c8698a9c0` |
| Objective-C 디스패치 | arm64에서 구현 레코드 4,349개와 클래스 및 메타클래스 레코드 844개. 포인터/메타데이터 한계로 일부 조회만 완료 | `ev_1813dda55c9f33014acbb3b5c3be97f1654e275b19003e4adc89b0b921416df2` |

주소는 arm64 메타데이터의 구현 주소다. NIB 액션과 디스패치에서 같은 클래스·셀렉터를 관측한 경우에만 구현 주소를 적었다. 액션 이름은 화면 연결 근거로 사용했고, 실행 결과와 분기 조건은 공식 문서 또는 인수 시나리오에서 따로 확인한다.

## 기능에 연결되는 정적 근거

| ID | 확인한 리소스와 액션 | 관련 명세 |
| --- | --- | --- |
| R1 | DMG 인벤토리에 엔진별 폼과 프레임워크, SSH 버전별 구성 요소가 있다. ClickHouse 네이티브/HTTP, Mongo/MongoLegacy, MySQL 5.7/9.7의 프레임워크가 관측된다. | 드라이버 표 |
| R2 | Info.plist는 `sql/psql`, `sqlite/db/sqlite3`, `duckdb/ddb`, `parquet`, `tableplusconnection`, `tableplusplugin`을 등록한다. PostgreSQL, MySQL, SQL Server, Redis, CockroachDB, Vertica, Oracle, MongoDB, Elasticsearch, Snowflake, MariaDB, Redshift, Greenplum의 URL 스킴과 SSH 변형, `tableplus` 스킴이 선언됐다. | CON-06, EXT-02 |
| R3 | `ConnectionWindow.nib`의 가져오기/내보내기, `ConnectionPartSSHController.nib`, `PostgreSQLForm.nib`, `TagManagerWindow.nib`, `OpenAnythingController.nib`, `WorkspaceWindow.nib`, `PluginWindow.nib`, `NotificationController.nib`, 배포된 테마 JSON과 `SettingThemeController.nib` 인벤토리를 확인했다. | CON, NAV, PREF, EXT |
| R4 | `QueryController.nib`의 `executeControlAction:` ↔ `QueryController` `0x100397a6c`, `splitResultAction:` ↔ `0x10039a1e8`, `exportResultsFromAllTabs:` ↔ `0x10039abbc`. 실행 모드, 결과 분할과 전체 탭 내보내기 진입점의 정적 근거다. | SQL, IO-03 |
| R5 | `TableDataController.nib`의 `exportFilterResult:`, `FilterViewController.nib`의 `addFilter:`, `applyFilter:`, `applyQuery:`, `JsonTreeController.nib`, `QuickLookWindow.nib`를 확인했다. CSV/JSON/SQL 가져오기 NIB에 각각 `startImport:`가 있고 SQL 쪽 구현은 `ImportSQLWizardWindow` `0x10061806c`에서 관측했다. | ROW, FLT, IO |
| R6 | `SafeModeWindow.nib`, `WarningModeWindow.nib`, `WorkspaceWindow.nib`을 확인했다. `WorkspaceWindow.changeSafeMode:`는 `0x10067f924`, `WarningModeWindow.sendAction:`은 `0x1004d51d0`이다. `WorkspaceWindow.commitChanges:`는 네이티브 메타데이터의 `0x1006826e0`에서 별도로 확인했다. `WHERE` 경고의 출시 근거는 D0이다. | SAFE, ROW-04 |
| R7 | `PGUserManagerWindow`에 권한 추가/회수 액션, `applyChanges:` 구현 `0x10064f65c`가 있다. `ProcessListWindow.nib`의 `killQueries:` 구현은 `0x100776964`다. 테이블 구조·인덱스·CHECK·DDL·FK·시퀀스·트리거의 NIB나 인벤토리 항목을 확인했다. | OBJ, ADM |
| R8 | `DiagramWindow.nib`에 `searchTables:`, `rearrangeObjects:`, `changeSort:`, `zoomIn:`이 있다. `MetricsBoardWindow.nib`에 보드 복제·import/export·위젯 추가 액션이 있다. 아래 번들 가이드에서 Diagram과 Metrics의 작업 범위도 확인했다. | ERD, BOARD |
| R9 | `SyncWindow.nib`에서 `startSync:`와 `scheduleSync:`, `BackupWindow.nib`와 `RestoreWindow.nib`를 확인했다. 네이티브 쪽에 `BackupScheduler`, `ScheduledTaskSession`, `ScheduleApprovalSheet`가 있고 PostgreSQL 10.5–18.0 제품군과 MySQL 5.7/8.0의 dump/restore 리소스가 들어 있다. | SYNC, JOB |
| R10 | `AIQueryApprovalPopover.nib`의 `approveAction:` ↔ `0x10056c61c`, AI 문맥·대화 NIB, `MCPTokenSetupWindow.nib`의 `createToken:`, 활동 창 NIB, `Contents/MacOS/tableplus-mcp`와 아래 가이드가 있다. | AI, MCP |

## 번들 가이드

패키지에 들어 있는 `Contents/Resources`의 Markdown은 제품 동작을 설명하는 자료로 읽었다. 앱 설치, 에이전트 연결, SQL 실행 지시로 사용하지 않았다.

- `mcp-guide-diagram.md`에는 `diagram_get`, `diagram_apply`, `diagram_review_sql`, `diagram_view`가 있다. 사용 설명에 따르면 `apply`는 한 호출의 변경을 모두 초안으로 받아들이거나 전체 거절하며, `review_sql`은 저장 예정 SQL을 보여준다. `view`는 스키마, 새로고침, 정렬, 재배치, 확대, 대상 객체, 색상, 위치와 선택적 이미지를 다룬다. 실제 DB 작업은 사용자 커밋 단계에 귀속된다.
- `mcp-guide-overview.md`에는 `list_connections`, `list_open_connections`, `list_tables`, `describe_table`, `execute_read_query`, `execute_query`가 들어 있다. Metrics 접두사 `metrics_board_`의 `list`, `get`, `create`, `apply`, `arrange`, `run`, `log`, `inspect`, `connections`, `rename`, `delete`, `export`, `import`도 확인했다. 조회와 실행 권한이 구분되며 쓰기·데이터 이동의 승인 동작은 A13에서 검증한다.
- `MetricsBoardGuide.md`에서 아이템 종류, 연결 관계, 결과와 이벤트 전달, 쿼리, 배치와 설정 항목의 문서화 범위를 확인했다. Quarry의 데이터 모델은 저장·복구 및 연결 권한을 독립적으로 정의한다.

## 공식 사용 설명

아래 자료는 854에 대한 REA 증거로 환산하지 않는다. 릴리스 노트는 빌드별 근거다. 나머지는 해당 사용자 동작을 설명하며, 빌드 차이 또는 문서 간 충돌은 재현 기록에 남긴다.

| ID | 자료 |
| --- | --- |
| D0 | [macOS 릴리스 노트](https://tableplus.com/osx/changelog) |
| D1 | [연결 및 CLI](https://tableplus.com/docs/gui-tools/manage-connections) · [시작하기](https://tableplus.com/docs/getting-started) |
| D2 | [앱 인터페이스](https://tableplus.com/docs/gui-tools/the-interface) · [Open Anything](https://tableplus.com/docs/gui-tools/open-anything) · [Jump](https://tableplus.com/docs/gui-tools/jump) |
| D3 | [편집기](https://tableplus.com/docs/query-editor/editor-basics) · [자동완성](https://tableplus.com/docs/query-editor/autocomplete) · [쿼리 매개변수](https://tableplus.com/docs/query-editor/query-parameters) · [즐겨찾기](https://tableplus.com/docs/query-editor/keyword-binding-favorite) · [히스토리](https://tableplus.com/docs/query-editor/query-history) · [스트리밍](https://tableplus.com/docs/query-editor/streaming-results-and-async-loading) · [쿼리 결과](https://tableplus.com/docs/query-editor/working-with-query-results) |
| D4 | [테이블 행](https://tableplus.com/docs/gui-tools/working-with-table/row) · [필터](https://tableplus.com/docs/gui-tools/filter) · [DB 검색](https://tableplus.com/docs/gui-tools/search-in-database) · [JSON 및 트리](https://tableplus.com/docs/gui-tools/working-with-table/json-and-tree) |
| D5 | [DB](https://tableplus.com/docs/gui-tools/database) · [객체](https://tableplus.com/docs/gui-tools/database-objects) · [제약](https://tableplus.com/docs/gui-tools/working-with-table/constraint) · [역할 및 권한](https://tableplus.com/docs/gui-tools/user-management) · [프로세스](https://tableplus.com/docs/gui-tools/process-list) |
| D6 | [변경 검토와 안전 모드](https://tableplus.com/docs/gui-tools/code-review-and-safemode) · [안전 모드 정책](https://tableplus.com/docs/gui-tools/code-review-and-safemode/safe-mode) |
| D7 | [가져오기 및 내보내기](https://tableplus.com/docs/gui-tools/import-and-export) |
| D8 | [ER Diagram](https://tableplus.com/docs/gui-tools/diagram) |
| D9 | [Sync Database](https://tableplus.com/docs/gui-tools/sync-database) · [예약](https://tableplus.com/docs/gui-tools/schedule-tasks) · [백업·복원](https://tableplus.com/docs/gui-tools/backup-and-restore) |
| D10 | [Metrics Board](https://tableplus.com/docs/gui-tools/metrics-board) · [LLM](https://tableplus.com/docs/llm-plugin) · [MCP](https://tableplus.com/docs/preferences/mcp) |
| D11 | [환경설정](https://tableplus.com/docs/preferences/general) · [폰트 및 테마](https://tableplus.com/docs/preferences/fonts-and-colors) · [키맵](https://tableplus.com/docs/preferences/keymap) · [플러그인](https://tableplus.com/docs/utilities/plugin) · [앱 메뉴](https://tableplus.com/docs/gui-tools/the-interface/menu) · [DBngin](https://tableplus.com/docs/utilities/dbngin) |
| D12 | [드라이버](https://tableplus.com/docs/overview) · [드라이버별 연결 설정](https://tableplus.com/docs/gui-tools/manage-connections) |

## 실행 검증이 필요한 항목

| ID | 재현할 조건 |
| --- | --- |
| V1 | 사용자가 만든 시험용 `.tableplusconnection` 파일의 스키마, 암호 보호와 그룹/비밀 선택의 왕복, 저장 위치. `Info.plist`에서 확인한 것은 파일 열기 등록이다. |
| V2 | 메뉴·포커스별 키, 최초 설정, 실행 도중 취소·창 닫기, Safe Mode 예외의 정확한 조건. 예를 들어 지금의 플러그인 문서에 있는 `⌘L`과 과거 변경 기록의 컬럼 이동 단축키가 겹친다. |
| V3 | 기능 노출 조건, 다중 창·라이선스별 범위, 플러그인 실행 계약, MCP 실제 `tools/list`의 JSON 스키마·오류, Board·Diagram AI 승인 타이밍, Parquet의 실제 진입점. 번들 리소스가 있더라도 현재 메뉴에 노출되는지는 별도 확인이 필요하다. |
| V4 | 엔진별 인증, 권한과 제약, 특수 타입, 동기화와 실패·복구의 커밋 결과. [드라이버별 명세](driver-matrix.md)와 [인수 시나리오](acceptance.md)에 입력과 기대값이 있다. |

## 분석 재현

다음 명령은 로컬에서 DMG와 앱을 읽으며 REA JSON을 별도 임시 디렉터리에 기록한다. `decode-interface-builder`는 이 CLI 버전에서 한 번에 최대 64개 문서를 처리한다. 64개 밖의 특정 자료를 확인할 때는 같은 `Info.plist`와 필요한 `.nib`만 임시 `.app` 구조에 복사하고 원본 SHA-256을 비교한 뒤 동일 명령을 돌린다.

```bash
tableplus_dmg="$HOME/Downloads/TablePlus.dmg"
tableplus_rea_dir=$(mktemp -d /tmp/quarry-tableplus.XXXXXXXX)
tableplus_app="$tableplus_rea_dir/mount/TablePlus.app"
mkdir "$tableplus_rea_dir/mount"

rea inspect-artifact "$tableplus_dmg" --detail summary \
  --evidence_output "$tableplus_rea_dir/dmg.evidence.json" --json

hdiutil attach -readonly -nobrowse -noautoopen \
  -mountpoint "$tableplus_rea_dir/mount" "$tableplus_dmg"
rea inspect-plist "$tableplus_app" --json > "$tableplus_rea_dir/plist.json"
rea inspect-macho "$tableplus_app" --detail summary \
  --evidence_output "$tableplus_rea_dir/macho.evidence.json" --json
rea decode-interface-builder "$tableplus_app" --json > "$tableplus_rea_dir/ui.json"
rea inspect-native-dispatch-metadata "$tableplus_app" --max-records 20000 \
  --json > "$tableplus_rea_dir/dispatch.json"
hdiutil detach "$tableplus_rea_dir/mount"
```

이번 확인은 분석 대상으로 지정한 앱을 실행하거나 DB에 접속하지 않은 정적 조사다. 메뉴 접근 조건·라이선스별 범위, 함수 내부 알고리즘, 실제 DB 변경, 오류·타임아웃, 공급자 버전별 UI는 아직 런타임 증거가 없다.
