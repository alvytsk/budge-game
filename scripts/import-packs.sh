#!/usr/bin/env bash
# Заливает в библиотеку все паки из папки (§8, `budge import-pack`).
#
# Пак — это zip-архив или обычная папка с картинками: имя пака — название
# темы, имя файла — ответ. Папка по дороге упаковывается во временный zip,
# потому что `import-pack` читает только архивы; пустая папка (тема ещё не
# собрана) пропускается с предупреждением.
#
# Контейнер не видит диск оператора, поэтому каждый архив сначала копируется
# в `api:/tmp`, импортируется и удаляется (удаление — от root, см. ниже). Пак,
# чьё имя начинается на «секрет», уходит с флагом --secret: имя — это название
# темы, так что «секрет Антона.zip» станет секретной темой «секрет Антона».
#
# Импорт идемпотентен: повторный запуск не удваивает темы, а добавляет то,
# что появилось в паках. Первая же ошибка останавливает всё — ответ на
# отказ почти всегда «починить пак и запустить снова», и это безопасно.
#
#   scripts/import-packs.sh [папка]        по умолчанию /mnt/d/Projects/budge
set -euo pipefail

packs="${1:-/mnt/d/Projects/budge}"
[ -d "$packs" ] || { echo "нет такой папки: $packs" >&2; exit 1; }
# До `cd`: относительный путь считается от того места, где запустили скрипт.
packs="$(cd "$packs" && pwd)"
cd "$(dirname "$0")/.."

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

shopt -s nullglob
archives=("$packs"/*.zip)
folders=("$packs"/*/)

for folder in "${folders[@]}"; do
    folder="${folder%/}"
    name="$(basename "$folder")"
    if [ -z "$(find "$folder" -type f -print -quit)" ]; then
        echo "пропускаю пустую папку: $name" >&2
        continue
    fi
    if [ -e "$packs/$name.zip" ]; then
        echo "пропускаю папку $name: рядом лежит $name.zip" >&2
        continue
    fi
    # python3, а не zip: он помечает русские имена как UTF-8.
    python3 -m zipfile -c "$work/$name.zip" "$folder"
    archives+=("$work/$name.zip")
done

[ ${#archives[@]} -gt 0 ] || { echo "в $packs нет ни .zip, ни папок с картинками" >&2; exit 1; }

echo "паков к импорту: ${#archives[@]}"
for archive in "${archives[@]}"; do
    name="$(basename "$archive")"
    docker compose cp "$archive" "api:/tmp/$name"
    if [[ "$name" == секрет* || "$name" == Секрет* ]]; then
        echo "→ $name (секретная тема)"
        docker compose exec -T api budge import-pack "/tmp/$name" --secret
    else
        echo "→ $name"
        docker compose exec -T api budge import-pack "/tmp/$name"
    fi
    # cp кладёт файл от root, а /tmp со sticky-битом: пользователь budge
    # (uid 10001), под которым живёт api, свой же архив удалить не может.
    # И неубранный /tmp — это мусор в эфемерном слое контейнера, а не
    # причина останавливать импорт остальных паков.
    docker compose exec -T --user root api rm -f "/tmp/$name" ||
        echo "  (не удалось убрать /tmp/$name — не страшно)" >&2
done
echo "готово"
