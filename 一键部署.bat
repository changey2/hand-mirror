@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ================================================
echo   灵巧手镜像 · 推送并部署
echo ================================================
echo.
echo 目标仓库：https://github.com/changey2/hand-mirror
echo.
echo 如果这个仓库还不存在，先在浏览器打开：
echo   https://github.com/new?name=hand-mirror
echo   可见性选 Public，不要勾 README / .gitignore / license，点 Create
echo.
pause

git remote remove origin 2>nul
git remote add origin https://github.com/changey2/hand-mirror.git
git branch -M main

echo 正在推送，首次会弹出 GitHub 登录窗口，登录一次即可...
echo.
git push -u origin main

if errorlevel 1 (
  echo.
  echo 推送失败。常见原因：
  echo   1^) 仓库还没建
  echo   2^) 建仓库时勾了 README，导致历史冲突，先执行：git pull --rebase origin main
  echo   3^) 弹窗登录被取消
  echo.
  pause
  exit /b 1
)

echo.
echo ================================================
echo   推送成功
echo   最后一步（浏览器里点三下）：
echo   https://github.com/changey2/hand-mirror/settings/pages
echo   Source 选 Deploy from a branch
echo   Branch 选 main，目录选 / (root)，点 Save
echo   等 1-2 分钟，访问 https://changey2.github.io/hand-mirror/
echo ================================================
echo.
pause
