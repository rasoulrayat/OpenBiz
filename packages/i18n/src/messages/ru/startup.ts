import type { PartialTranslation } from "../../message";
import type { messages as source } from "../en/startup";

export const messages = {
  "startup.failedTitle": "OpenBiz не удалось запустить",
  "startup.failedBody":
    "{message}\n\nЛокальные данные не сброшены и не перезаписаны. Шаги восстановления — в руководстве по устранению неполадок.",
  "startup.archiveChangedTitle": "Файлы OpenBiz изменены",
  "startup.archiveChangedBody":
    "Другая программа изменила файл OpenBiz app.asar. Сейчас OpenBiz работает, но после выхода он больше не запустится.\n\nЧтобы исправить это, установите OpenBiz заново. Ваши локальные данные сохранятся.",
  "startup.archiveChangedDownload": "Скачать OpenBiz",
  "startup.filesDamagedBody":
    "Некоторые файлы OpenBiz повреждены или отсутствуют.\n\nЧтобы исправить это, установите OpenBiz заново. Ваши локальные данные сохранятся.",
  "startup.newerDataUpdatingTitle": "Обновление OpenBiz",
  "startup.newerDataUpdatingBody":
    "Более новая версия OpenBiz сохранила ваши данные. OpenBiz устанавливает последнюю версию и затем откроется снова.\n\nВаши локальные данные не были сброшены или перезаписаны.",
  "startup.newerDataTitle": "Установите последнюю версию OpenBiz",
  "startup.newerDataBody":
    "Более новая версия OpenBiz сохранила ваши данные, и эта версия ({version}) не может их открыть. Установите последнюю версию, чтобы открыть данные.\n\nВаши локальные данные не были сброшены или перезаписаны.",
  "startup.newerDataDownload": "Скачать OpenBiz",
  "startup.newerDataGuide": "Открыть руководство",
  "startup.newerDataQuit": "Выйти",
  "startup.newerDataLoopTitle": "Последняя версия OpenBiz не открылась",
  "startup.newerDataLoopBody":
    "Более новая версия OpenBiz сохранила ваши данные, и эта версия ({version}) не может их открыть. OpenBiz {loopVersion} несколько раз подряд останавливался до открытия, поэтому он не будет установлен снова.\n\nУстановите версию новее {loopVersion}, когда она появится. Чтобы получить помощь, откройте руководство.\n\nВаши локальные данные не были сброшены или перезаписаны.",
  "startup.newerDataReleases": "Показать версии",
  "startup.recoveryWindowTitle": "Восстановление OpenBiz",
  "startup.recoveryTitle": "OpenBiz не открылся",
  "startup.recoveryBody": {
    one: "OpenBiz {version} остановился до открытия {count} раз подряд. Ваши локальные данные не сброшены и не перезаписаны.",
    few: "OpenBiz {version} остановился до открытия {count} раза подряд. Ваши локальные данные не сброшены и не перезаписаны.",
    many: "OpenBiz {version} остановился до открытия {count} раз подряд. Ваши локальные данные не сброшены и не перезаписаны.",
    other:
      "OpenBiz {version} остановился до открытия {count} раза подряд. Ваши локальные данные не сброшены и не перезаписаны.",
  },
  "startup.recoveryHint":
    "Попробуйте снова или установите последнюю версию, которая открывалась. Чтобы получить помощь, экспортируйте диагностику и отправьте файл вместе с отчётом.",
  "startup.recoveryHintLatest":
    "OpenBiz не нашёл более раннюю версию, которая может открыть ваши данные. Попробуйте снова или установите последнюю версию. Чтобы получить помощь, экспортируйте диагностику и отправьте файл вместе с отчётом.",
  "startup.recoveryRetry": "Повторить",
  "startup.recoveryPreviousVersion": "Скачать прошлую версию",
  "startup.recoveryLatestVersion": "Скачать последнюю версию",
  "startup.recoveryExportDiagnostics": "Экспорт диагностики",
  "startup.recoveryOpenDataFolder": "Открыть папку данных",
  "startup.recoveryQuit": "Выйти",
  "startup.recoveryDiagnosticsSaved": "Файл диагностики сохранён.",
  "startup.recoveryActionFailed": "OpenBiz не удалось выполнить это действие.",
  "startup.databaseCheckTitle": "Проверка базы данных",
  "startup.databaseCheckBody":
    "OpenBiz проверяет ваши данные перед запуском. Для большой базы данных это может занять несколько минут.",
} as const satisfies PartialTranslation<typeof source>;
