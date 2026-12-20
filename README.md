# Agent Queue

Run development tasks in dependency order with OpenCode. Save several queues, select a batch for later, and keep working on unrelated tasks when a check fails. The runner is local. Your chosen model may be remote.

**Early preview for trusted repositories.** Use a disposable clone first. Git worktrees isolate edits, not processes. Repository setup, checks, Git configuration, skills and OpenCode plugins can execute code with your account's permissions. Inspect them before use. Keep credentials and sensitive data out of prompts, diffs, logs and configuration. Diagnostics and changes can reach the configured model. Filename filters and redaction are incomplete.

## Start

Install Node.js 24, Git with a configured commit identity and the native OpenCode CLI. Configure your provider in OpenCode first. Verify that your model appears in `opencode models`. Use an executable on PATH or set `AGENT_QUEUE_OPENCODE` to its absolute path. On Windows, an explicit OpenCode .cmd or .bat launcher is supported if its path and arguments contain no spaces or shell-special characters. Use a native executable for paths with spaces.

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

One task runs at a time. Each task starts its own developer session. The agent can request a configured check by index. The runner verifies changes and asks a separate reviewer to approve the diff. Fixes reuse the developer session. A review may include notes, but its final line must be APPROVE or CHANGES_REQUIRED. An invalid verdict gets one clarification; a second invalid response stops the task. Retrying a review-loop failure re-verifies existing work before editing it. Push failures leave local commits intact. Inspect the results before merging. The runner uses Git plumbing to commit the reviewed tree, so normal commit hooks do not run. Include required checks explicitly.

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

### Адаптивное исправление

Для нового запуска задайте размер контекста в токенах (например, 262144 для
256K). При пустом поле используется лимит выбранной модели в указанном
opencode.json, если это обычный JSON и лимит найден. Порог новой сессии
настраивается (по умолчанию 70%, 0 отключает адаптацию). На этапе fix
сравнивается общее число токенов последнего завершённого шага текущей
сессии разработки с заданным лимитом. Это оценка, а не измерение KV-кэша.
Если финальный шаг не получен или счётчик недостоверен, сессия сохраняется.
При достижении порога новая сессия получает исходную задачу, план, список
изменённых файлов, предыдущую сводку и диагностику. Рабочая копия и бюджет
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
A nonzero formatter exit is sent to the same bounded fix loop as a failed check, including when a developer requests an intermediate check. Unexpected HEAD changes, protected filenames and out-of-scope formatter edits still stop immediately. Set `maxFixAttempts` (1–10, default 3) to bound regular fix rounds per task attempt; repeated identical trees still stop early. Intermediate requested checks retain their separate limit.

Optional `eslintFix: true` runs the locally installed ESLint with `--fix` on changed JS/TS/Svelte files in the closest workspace with a flat ESLint configuration. It does not install dependencies, and the normal lint command remains mandatory if configured. The option is off by default. Optional `preflight` is an array of argument arrays, e.g. `[["git","--version"],["node","--version"]]`. These user-selected environment checks run in the original repository before worktrees or model calls (also on resume), with a 60-second timeout each. Use read-only probes; they do not prove OS-specific integration tests can pass. New settings are saved with project profiles and new runs. Retrying an older formatting failure rechecks its existing worktree before editing.

### Профили очередей и изменение запущенных очередей

В редакторе каждой очереди назначается сохранённый профиль. Очереди без профиля
используют поля панели «Настройки по умолчанию». Загрузка профиля в панель нужна
для редактирования; изменения сохранённого профиля действуют на новые запуски.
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

## Automatic research and verification (OpenCode 1.x)

Agent Queue reads role instructions from its own `skills/` directory. Project
AGENTS.md and skills stay in place. Planning remains optional and sequential.
The developer receives the plan and paths from successful planner reads. A
small fix on already reviewed paths may resume the independent reviewer with
the delta. New paths, schema/migration edits, large changes, model changes,
high measured context usage and explicit retries get a fresh full review.
Repeated reads are estimates based on matching arguments between edits.
They never stop a task. An unchanged rejected tree stops before another review.

The local qdocs MCP tool accepts only named topics in src/docs-server.js.
Requests go to fixed public documentation URLs (including upstream GitHub
sources) or fixed GitHub and npm searches for public candidates. If CONTEXT7_API_KEY is set when starting the runner, the tool first
uses the Context7 API with a fixed library ID and query. The key is inherited
by OpenCode and its child tools. Use only trusted installations. No free-text
search, arbitrary URLs or registry installation. Check versions against the
project because upstream docs can describe newer releases.

An installed serena executable on PATH enables three symbol lookup tools.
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
tree are reused. All configured final checks still run. Session statistics
are exported in the background and drained before releasing the run lock.
