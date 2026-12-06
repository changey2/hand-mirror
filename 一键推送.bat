@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ================================================
echo   灵巧手镜像 · 一键推送到 GitHub
echo ================================================
echo.
echo 请先在浏览器打开 https://github.com/new 新建仓库：
echo   仓库名建议：hand-mirror
echo   可见性必须选 Public（Pages 免费版只支持公开仓库）
echo   不要勾选 Add a README / .gitignore / license
echo.
echo 建好后复制仓库地址（形如 https://github.com/用户名/hand-mirror.git）
echo.
set /p REPO=粘贴地址后按回车：
if "%REPO%"=="" (
  echo 未输入地址，已取消。
  pause
  exit /b 1
)

git remote remove origin 2>nul
git remote add origin "%REPO%"
git branch -M main
echo.
echo 正在推送，首次会弹出 GitHub 登录窗口，登录一次即可...
echo.
git push -u origin main

if errorlevel 1 (
  echo.
  echo 推送失败。常见原因：
  echo   1^) 仓库名或用户名拼错
  echo   2^) 弹窗登录被取消
  echo   3^) 仓库里已有 README 导致冲突，先执行：git pull --rebase origin main
  echo.
  pause
  exit /b 1
)

echo.
echo 推送成功。最后一步：
echo   打开仓库页面 Settings -^> Pages
echo   Source 选 Deploy from a branch
echo   Branch 选 main，目录选 / (root)，点 Save
echo   等 1-2 分钟后访问 https://用户名.github.io/hand-mirror/
echo.
pause
