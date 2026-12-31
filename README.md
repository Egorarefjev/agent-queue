# Agent Queue

Run development tasks in dependency order with OpenCode. Save several queues, select a batch for later, and keep working on unrelated tasks when a check fails. The runner is local. Your chosen model may be remote.

**Early preview for trusted repositories.** Use a disposable clone first. Git worktrees isolate edits, not processes. Repository setup, checks, Git configuration, skills and OpenCode plugins can execute code with your account's permissions. Inspect them before use. Keep credentials and sensitive data out of prompts, diffs, logs and configuration. Diagnostics and changes can reach the configured model. Filename filters and redaction are incomplete.

## Start

Install Node.js 24, Git with a configured commit identity and the native OpenCode CLI. Configure your provider in OpenCode first. Verify that your model appears in `opencode models`. Use an executable on PATH or set `AGENT_QUEUE_OPENCODE` to its absolute path. On Windows, an explicit OpenCode .cmd or .bat launcher is supported if its path and arguments contain no spaces or shell-special characters. Use a native executable for paths with spaces.

OpenCode 1.x and 2.x use the same queue UI. QAgent detects the executable version and uses an isolated server for 2.x. To try 2.6.6 without replacing 1.x, install the official `@opencode/cli@2.6.6` package under a separate npm prefix and select its executable in a duplicate profile. Keep the existing provider configuration (V1 syntax is supported), choose a separate OpenCode data directory, and start with a small new queue. Do not switch binaries or reuse another version's session database during an active run. Restart Agent Queue after changing an installed executable in place. V2 has different compaction behavior and does not provide built-in LSP; separate MCP integrations remain available.

From the Agent Queue checkout on Windows or Linux, install the optional desktop shell and start it.

```sh
npm install --no-save electron@42
npm start
```

The desktop interface is currently in Russian. The CLI has no package dependencies.

1. Choose a repository and an existing **local** base branch. Update that branch yourself before starting if needed. To migrate a previous queue, use **Импорт JSON** in the settings sidebar and select its config.json. The importer retains the executable, provider configuration, data directory, setup and check commands, branch and model. It does not import arbitrary environment variables, task state or enable push. Inspect the imported commands before running.
2. Enter the full provider/model ID and verification commands. If OpenCode uses a custom configuration, enter its absolute executable path, configuration file path and optional data directory in the project settings. On Windows, the same .cmd launcher used by the old queue can be selected if its path is shell-safe. A blank configuration path uses the inherited OPENCODE_CONFIG or the default OpenCode configuration. Each task gets a fresh worktree. New runs default to the ignored `worktrees/` folder next to the installed Agent Queue. Choose a different absolute directory in **Папка рабочих копий** or set `workDirectory` in the CLI configuration. Existing runs retain their recorded worktrees; changing the setting only affects new runs. Add a setup command if dependencies must be installed. Commands use one argument per whitespace-separated word. For spaces or quoting use a JSON array on a line, e.g. `["node","--test","test/example file.js"]`. No shell expansion.
3. Name a queue and add tasks with unique names. In the dependency field enter earlier task names separated by commas. Use **Импорт .md** inside a queue to select multiple task files at once. Each Markdown filename becomes the task ID, without the extension. An optional first line such as `depends: task-a, task-b` imports the dependency list, and the rest becomes the prompt. Tasks are imported in filename order. Existing tasks are retained, and duplicate IDs are rejected. For previously completed dependencies, remove the corresponding links only after confirming they are included in the chosen base branch. Changes to settings and tasks are automatically saved to the local draft and restored when the application opens. **Сохранить** also writes the draft immediately. Validation errors are shown before switching to the run view. Only checked queues start.
4. Select **Связать очереди последовательно** to chain queues. Otherwise each starts from the selected branch. Push is off by default. When enabled the runner pushes each verified commit only to its own new `queue/*` branch on origin. In history, use **Отправить ветку (push)** to publish a queue’s verified commits manually without restarting agents. No force push, automatic PR, merge or release.
5. Click **Запустить выбранные**. During a run you can edit the next draft. The current run keeps a separate snapshot. When planning is enabled, the complete focused plan is saved in the run report and passed to the developer in a new session.

OpenCode v2 automatically forks a just-completed planning session for the first development step. The developer inherits the task, plan and earlier reads, then receives the developer instructions and check menu. Review remains independent. History shows the source session and first-step cache counters. For OpenCode 2.6.6, planning and development share the build agent's system prompt and tool schemas. Planning still runs in a separate process with a deny policy for all edits. Review keeps the plan agent. Other versions keep separate agents. The percentage shown for the first development step is the reported cache read count divided by all input tokens, including cache writes. Reusing the conversation does not guarantee a cache hit. Older clients, interrupted tasks and incompatible settings use the existing workflow. If the planning session is missing or exceeds the context window, the runner retries once with the full task and plan in a fresh session.

## CLI

Save a private configuration outside the checkout. Replace the repository path, branch, model and check commands with your own.

```json
{
  "repo": "<absolute repository path>",
  "base": "dev",
  "model": "provider/model",
  "push": false,
  "chain": false,
  "plan": false,
  "setup": [],
  "checks": [["node", "--test"]],
  "queues": [{
    "name": "Search",
    "tasks": [
      {"id":"filter","prompt":"Add a name filter and test empty input."},
      {"id":"sort","needs":["filter"],"prompt":"Keep filtered results sorted by name."}
    ]
  }]
}
```

```sh
npm run queue -- run config.json
npm run queue -- resume RUN_ID
npm run queue -- retry RUN_ID 1 filter
```

The queue number starts at 1. Run `npm test` to exercise the scheduler, mock agent and temporary Git repositories without a model.

## What happens during a run

Build and fix sessions verify affected behavior and leave full review to the independent reviewer. All roles can use native project skills. An OpenCode text response containing `<atem:function_calls>` in a review stops that review with TEXT_TOOL_CALL, even when followed by APPROVE. Check the provider response and chat template before retrying. The local report lists each OpenCode call, token usage, longest timed step and activity since its last successful edit. Step times include tool activity. Compaction counts are session snapshots and may overlap across calls. No timer stops a developer for investigating a risk.

One task runs at a time. Each task starts its own developer session. The agent can request a configured check by index. The runner verifies changes and asks a separate reviewer to approve the diff. The reviewer receives the whole diff when the estimated prompt fits. Multipart reviews require approval of every part and a final cross-component review. Check failures can reuse the developer session. Review corrections start in a dedicated session. A review may include notes, but its final line must be APPROVE or CHANGES_REQUIRED. An invalid verdict gets one clarification; a second invalid response stops the task. Retries reuse saved work and validate the Git tree before reusing completed checks or reviews. Push failures leave local commits intact. Inspect the results before merging. The runner uses Git plumbing to commit the reviewed tree, so normal commit hooks do not run. Include required checks explicitly.

Use **Отложить текущую** to defer a task and continue independent work. Dependents wait until a successful retry. Pause stops the current worker. Choose **История** and **Продолжить запуск** after a pause or interruption. Use **Повторить** for failed or deferred tasks. After a hard crash, ensure no orphaned worker is still writing before resuming.

When the branch has advanced, retry copies pending changes to a new worktree using a three-way patch. On conflict, inspect both paths in the report. Resolve the edits in the original worktree and retry. Never move or delete an active worktree. Worktrees are retained for inspection and can occupy substantial disk space. Clean up completed copies with Git worktree commands only after checking the queue branch.

Drafts, task text, summaries and run state are private local files in `.agent-queue` under your home directory. Markdown reports default to `reports/` beside Agent Queue, not the home directory. Set **Папка отчётов** or the absolute top-level CLI option `reportDirectory` for new runs. Worktree files and installed dependencies belong in the configured work directory. Protect that directory. The runner imports Markdown task definitions only. It does not migrate previous orchestrator sessions, reports or completed states.

Only one runner can own a local state directory. Stop older versions before upgrading. Windows uses a named pipe and Linux uses an abstract Unix socket. Neither needs a TCP port or a stale file cleanup step. Use a local home directory in a single OS session, not a shared directory across hosts or containers.

### Наблюдение за запуском

«Очереди» — редактор задач и настроек. «Текущий запуск» — один активный
запуск: прогресс, текущая задача, этап, номер вызова, время работы, последняя
ошибка и управление паузой. «История» — компактный список сохранённых запусков;
откройте нужную запись для продолжения или повторной попытки. Удаление записи
запуска не удаляет рабочие копии и Git-ветки, но лишает возможности возобновить
этот запуск.

При ошибке проверки сохраняются ограниченные фрагменты диагностических строк и конец вывода, а не только последние символы журнала. Эти же данные получает исправляющая сессия. При повторении неизменённого дерева после неудачной проверки очередь останавливает задачу, сохраняя рабочую копию.

После каждой завершённой, отложенной или остановленной задачи обновляется локальный Markdown-отчёт `reports/дата — проект — очередь — короткий ID.md`: результаты, проверки, время, токены, вердикты и замечания ревьюера по задачам. Повторный запуск обновляет этот файл. Старые отчёты остаются на прежнем месте; при возобновлении создаётся отчёт в новой папке. В истории можно открыть папку, скопировать полный отчёт или отдельно Markdown для описания PR конкретной очереди. Перед публикацией проверьте текст модели: он может содержать внутренние сведения. Для связанных очередей сверяйте описание с фактическим diff PR. Он не попадает в рабочий репозиторий; отдельный файл сохраняется при удалении записи истории. Старые ревью без сохранённого текста нельзя восстановить.

В отчёте отдельно показаны токены за последний шаг и за весь вызов, число
известных сессий, подтверждённые сжатия, журнал действий и ошибок. Накопленные
токены не являются размером текущего контекста. Время работы суммирует
известные интервалы всех попыток без времени ожидания между ними; для старых
запусков данные могут быть неполными. Очереди в редакторе можно сворачивать,
их состояние сохраняется в черновике.

### Ревью и восстановление

Размер окна берётся из настроек очереди или лимитов выбранной модели в JSON OpenCode.
Для ревью учитываются также ограничения входа и выхода модели. Размер промпта с
задачей, зависимостями, планом и инструкциями оценивается по UTF-8 и структуре кода.
У разных токенизаторов оценка расходится с фактическим расходом. Если окно неизвестно,
QAgent сначала отправляет весь diff. При явной ошибке переполнения делится только
непрочитанный фрагмент. Сама задача и обязательные инструкции должны помещаться в окно.

При разбиении ревьюер получает список файлов и предыдущие выводы. Если они занимают
слишком много места, модель готовит сводку. В журнале сохраняются исходные замечания
с маскировкой известных секретов. Итоговое ревью сверяет связи между компонентами,
контракты и повторяющийся код по рабочей копии. Блокирующее замечание на любом этапе
требует исправления, даже если итоговый вердикт положительный.

После паузы QAgent сверяет дерево Git и настройки с сохранёнными результатами.
Изменение дерева или команд сбрасывает пройденные проверки. Смена модели, окна
или инструкций ревью запускает повторное ревью. Прерванная команда может выполниться
повторно. Проверки должны быть воспроизводимыми. Изменение внешней среды или
игнорируемых файлов без изменения дерева Git автоматически не обнаруживается.
В Unix запуск защищён файловой блокировкой через встроенный в Node.js SQLite,
в Windows используется именованный канал. Закройте старую версию перед обновлением.

### Адаптивное исправление

Для нового запуска задайте размер контекста в токенах (например, 262144 для
256K). При пустом поле используется лимит выбранной модели в указанном
opencode.json, если это обычный JSON и лимит найден. Порог новой сессии
настраивается (по умолчанию 70%, 0 отключает адаптацию). При исправлении ошибок проверок
сравнивается общее число токенов последнего завершённого шага текущей
сессии разработки с заданным лимитом. Это оценка, а не измерение KV-кэша.
Если финальный шаг не получен или счётчик недостоверен, сессия сохраняется.
При достижении порога вне исправлений ревью новая сессия получает задачу, список
изменённых файлов, предыдущую сводку и диагностику. План передаётся при восстановлении или незавершённой разработке. Рабочая копия и бюджет
попыток не сбрасываются. План и ревью по-прежнему независимы.

### Журнал, сжатия и профили

Журнал показывает время, инструмент и доступный путь файла внутри рабочей
копии, а также ошибки OpenCode и хвост диагностики неуспешных проверок.
Хранится до 200 событий на вызов, без текста рассуждений и полных результатов
инструментов. Диагностика ограничена по длине, известные форматы секретов
редактируются; произвольные секреты в выводе нельзя гарантированно распознать.

Сжатия считаются по подтверждённым завершённым записям экспорта сессии
OpenCode v1/v2 после завершения вызова, с дедупликацией по сессии. Экспорт
ограничен 8 MiB и 12 секундами на команду, текст истории не сохраняется.
При неизвестном формате или недоступном экспорте счётчик показывает
неизвестные/частичные данные. Падение наполненности контекста не считается
сжатием. Алгоритм адаптивного fix не изменён.

Профили сохраняются локально в `.agent-queue/profiles.json` и позволяют
переключать настройки проекта, модели и проверок без изменения очередей.

### Автоформатирование

Укажите необязательные команды автоформатирования в настройках. Каждая
команда должна содержать один отдельный аргумент `{files}`, который заменяется
списком изменённых обычных файлов задачи. Например, для установленного Prettier:

```text
npm exec --offline --yes=false -- prettier --write --ignore-unknown -- {files}
```

Команды запускаются перед запрошенными и итоговыми проверками. Снимок для
ревью/коммита создаётся после форматирования; обычные проверки остаются
немутирующими. Ошибка форматтера или изменение постороннего файла останавливает
задачу с диагностикой. Для продолжения уже сохранённого запуска с новым
форматированием используйте отдельную кнопку «Продолжить с автоформатированием».

### Recoverable formatting and environment checks

New implementation plans are requested in English, while task prompts and the interface may remain Russian. Existing saved plans are retained.
A nonzero formatter exit is sent to the same bounded fix loop as a failed check, including when a developer requests an intermediate check. Unexpected HEAD changes, protected filenames and out-of-scope formatter edits still stop immediately. Set `maxFixAttempts` (positive integer, default 3) to bound regular fix rounds per task attempt; repeated identical trees still stop early. Each requested command can run once plus the configured fix budget. Repeating it on an unchanged tree with unchanged guidance stops a loop.

Optional `eslintFix: true` runs the locally installed ESLint with `--fix` on changed JS/TS/Svelte files in the closest workspace with a flat ESLint configuration. It does not install dependencies, and the normal lint command remains mandatory if configured. The option is off by default. Optional `preflight` is an array of argument arrays, e.g. `[["git","--version"],["node","--version"]]`. These user-selected environment checks run in the original repository before worktrees or model calls (also on resume for unfinished queues). Preflight and Git push use the configured command and idle timeouts. Use read-only probes; they do not prove OS-specific integration tests can pass. New settings are saved with project profiles and new runs. Retrying an older formatting failure rechecks its existing worktree before editing.

### Профили очередей и изменение запущенных очередей

В редакторе каждой очереди назначается сохранённый профиль. Очереди без профиля
используют «Настройки по умолчанию». При выборе профиля в панели или карточке
очереди сразу отображаются его настройки. Переключение не меняет настройки по
умолчанию и не назначает профиль другим очередям. Изменения профиля применяются
к новым запускам только после нажатия «Сохранить профиль»; при переключении с
несохранёнными изменениями приложение запрашивает подтверждение. Общая папка
отчётов и последовательный запуск не зависят от профиля.
Выбор последовательного выполнения относится ко всему запуску: следующая очередь
ждёт завершения предыдущей, но наследует её Git-ветку только при совпадении
локального репозитория и исходной ветки.

В текущем запуске или истории раскройте нужную очередь и нажмите «Настройки
запуска». Изменения хранятся отдельно от прогресса и действуют после сохранения:
модель — со следующего обращения к агенту, лимит исправлений — со следующей
проверки бюджета, команды проверок/форматирования — со следующего цикла проверки.
Текущая операция не прерывается. Таймауты задаются в миллисекундах (0 для
отключения общего лимита, не лимита отсутствия вывода). Preflight выполняется
при следующем входе в очередь, setup — для ещё не подготовленных рабочих копий.
Репозиторий, исходная ветка, расположение worktree и пути OpenCode неизменяемы.
Увеличение исчерпанного бюджета и повтор задачи сначала проверяют сохранённые
изменения, затем расходуют оставшиеся попытки исправления. Для старых запусков
без счётчика исчерпанный бюджет оценивается по исходной настройке.

Кнопка копирования рядом с ошибкой копирует доступную диагностику, включая
сохранённый вывод упавших команд (до 64 тыс. символов на проверку, начало и конец
при переполнении; известные форматы секретов маскируются). Старые записи содержат
только ранее сохранённые фрагменты.

В разделе «Инструкции для модели» можно задать общие правила и отдельные
дополнения для планировщика, разработчика, исправлений и ревьюера. Сохраните профиль
перед запуском. Поля необязательны, исходное задание сохраняется. Исправления
используют поле «Исправления». В продолжающейся сессии сохраняется история разработки.
Обязательные для всех этапов требования поместите в общие правила. Журнал показывает причину выбора полного или точечного ревью.
Не указывайте секреты. Текст сохраняется локально и передаётся модели.
Журнал показывает имя скилла и результат загрузки по событиям OpenCode
`skill`. Чтение SKILL.md через read отображается как чтение файла.

В «Настройках запуска» → «Инструкции для модели» можно изменить пять полей
или загрузить их из назначенного профиля. Нажмите «Сохранить» для выбранной
очереди. Сохранение самого профиля не обновляет существующие запуски.
Уже начатый вызов и готовый план сохраняются. При смене общих инструкций
или правил разработки и исправлений следующий вызов разработки или исправления откроет
новую сессию OpenCode с той же рабочей копией. Для старых сессий без данных
об инструкциях такой переход возможен и при первом использовании промптов.

### Long-running calls and review severity

If OpenCode emits no stdout or stderr for `idleTimeout` (default 15 minutes),
the runner stops that process and retries the interrupted call once in a new
session with the same worktree. This shares the recovery attempt with other
transient errors. Silence alone never triggers a model reload. The total
process deadline and manual cancellation do not trigger this retry.

Repeated tool failures and repeated identical results do not count as new evidence.
If such steps persist for the configured idle interval, the runner retries once in
a fresh session, keeping the worktree. The existing step guard still applies
without a deadline. A second stall requires attention. This detects repetitive
tool use, not every form of unproductive exploration.

Reviewers must request changes for concrete critical and major defects.
Standalone CRITICAL: and MAJOR: findings also block contradictory approvals.
Minor polish can be deferred.

### Local PolyStrata recovery

Set the dedicated local PolyStrata HTTP port in the profile or run settings
(`polystrataPort`, blank by default). Only enable it for a queue using that
server. A CUDA allocation failure triggers a check of the Strata service on
127.0.0.1, unload and load of its current model through the v1 API, then a
readiness check before one retry of the interrupted call. The idle timeout
bounds recovery. Restarting clears the engine's active inference state and can
affect other clients. Busy servers are not forcibly stopped. If authentication
is enabled, supply POLYSTRATA_API_KEY in the QAgent environment. A stopped
HTTP server must be started separately. Persistent failures require attention.

New queue branches use a readable transliteration of the queue name and a short
run identifier, e.g. `queue/versii-zadach-abcdef12`. For generic numbered
queues the first task supplies the label. The first line of the task becomes
the commit subject. Use a short public title and keep private details out of
queue names and task headings. Resuming a run preserves its saved branch.

Review corrections start in a dedicated developer session on the existing
worktree. They retain the original requirements, profile constraints and
required findings. Within the input budget, QAgent includes changed paths,
the current patch for files cited by the reviewer and the developer summary.
The runner reads the patch from Git, so the agent needs no shell or external
directory access. The review receives the measured full diff length and files
changed by the latest formatting pass. Explicit task constraints still apply.
The full plan stays available to the reviewer. After edits,
the runner verifies the new tree and requests review again. Check failures
continue through the normal diagnostic workflow.

### Follow-up review

After a completed review requests changes, the next reviewer can check the
original findings and the cumulative Git diff since that review. The reviewer
must inspect affected callers and regressions and can request FULL_REVIEW.
The runner falls back to full review for structural or broad changes, unknown
snapshots, changed review settings, ambiguous replies or insufficient context.
Scope detection is heuristic. The same checks and approval gate apply in both modes.
## Automatic research and verification (OpenCode 1.x)

Agent Queue reads role instructions from its own `skills/` directory. Project
AGENTS.md and skills stay in place. Planning remains optional and sequential.
The developer receives the plan and paths from successful planner reads. A
small fix on already reviewed paths may resume the independent reviewer with
the delta. New paths, schema/migration edits, large changes, model changes,
high measured context usage and incompatible settings get a fresh full review.
Repeated reads are estimates based on matching arguments between edits.
Repeated lookups alone do not stop a task. An unchanged rejected tree skips redundant review and allows one fresh correction within the remaining budget.

OpenCode can hide patch for local models, leaving only edit and write.
Build and fix additionally receive local MCP tools qfiles_delete (path) and
qfiles_move (path, destination) for regular text and binary files. Use relative
paths inside the task worktree. Moves create missing parents and refuse existing
destinations. No recursive removal, symlinks, Git metadata or protected files.
Shell stays disabled. The runner stages deletions and rechecks structural changes
with a full review.

The local qdocs MCP tool accepts only named topics in src/docs-server.js.
Requests go to fixed public documentation URLs (including upstream GitHub
sources) or fixed GitHub and npm searches for public candidates. If CONTEXT7_API_KEY is set when starting the runner, the tool first
uses the Context7 API with a fixed library ID and query. The key is inherited
by OpenCode and its child tools. Use only trusted installations. No free-text
search, arbitrary URLs or registry installation. Check versions against the
project because upstream docs can describe newer releases.

OpenCode loads project and profile config. The runner forwards OPENCODE_CONFIG_DIR
and accepts strict JSON in OPENCODE_CONFIG_CONTENT. It overlays role permissions,
reserving qfiles, qdocs and qserena. Inline permission grants do not expand
the role. Use trusted configuration only, including agent overrides and plugins.
The role allows native skills, websearch where available, Context7 library
resolution and documentation lookup, and Playwright navigate, snapshot, resize,
wait and close. Use server names context7, playwright and serena. Use a disposable
browser profile and restrict origins at the server. These grants do not restrict
URLs or validate MCP parameters. Use only trusted MCP servers and test pages.
Browser code execution, uploads, shell and delegation are outside these grants.
For local tests request CHECK by index. The runner also runs final checks.

An installed serena executable on PATH enables three symbol lookup tools under
qserena, leaving the user server named serena intact. Inline mcp.serena suppresses
this fallback. If configured only in a file, both servers can start.
Otherwise the normal file tools remain available. No automatic downloads.
Serena may start language servers and create .serena metadata in a worktree.
Untracked root .serena files are excluded from task snapshots. Tool
permissions are not an OS sandbox. Review project configuration and plugins.

Dependency changes require separate human action outside the queue. The
runner compares Git snapshots against the task base, including deleted and
renamed files. Only scripts may change in existing package.json files.
Other covered manifests and lockfiles are listed in src/dependencies.js.
This is a diff policy, not protection against arbitrary commands in scripts,
ignored files, setup steps or unrecognized package managers. Review scripts.
Only repeated intermediate node --check requests for the same tracked source
tree are reused. Final checks follow the existing verification and resume rules. Session statistics
are exported in the background and drained before releasing the run lock.

Only the initial implementation uses planned-implementation. Enabling planning
after development has started does not trigger retrospective planning.
Fix calls use correction guidance even with a saved plan. A fresh diagnostic
session can use the plan as background. Review corrections keep the findings
through check failures and pauses without reintroducing the implementation plan.
The initial developer receives the complete plan plus up to four additional
paths. Independent review still verifies the plan against current code.
The call card counts completed lookups and measures elapsed time to the first
successful edit tool event per call. This does not guarantee a nonempty diff.
