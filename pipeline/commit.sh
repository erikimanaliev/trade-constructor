#!/usr/bin/env bash
# Коммит от имени бота: commit.sh "сообщение" пути...
# Рядом могут пушить люди и другие проверки, поэтому при отказе подтягиваем свежий main и пробуем снова.
set -euo pipefail
message=$1
shift
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add -A -- "$@"
if git diff --cached --quiet; then
  echo "Коммитить нечего"
  exit 0
fi
git commit -q -m "$message"
for n in 1 2 3 4 5; do
  if git push -q origin HEAD:main; then
    git log -1 --stat --format='%h %s'
    exit 0
  fi
  sleep $((n * 4))
  git pull -q --rebase origin main
done
echo "::error::Не получилось отправить коммит в main"
exit 1
