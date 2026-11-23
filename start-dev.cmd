@echo off
rem Starts the Muyik Music Studio development stack, each service in its own window.
set ROOT=%~dp0

start "Muyik AI service (8001)" cmd /k "cd /d "%ROOT%ai-service" && set "WHISPER_MODEL=base" && set "AI_SERVICE_KEY=dev-ai-service-key" &&.venv\Scripts\python -m uvicorn app.main:app --port 8001"
start "Muyik API (5080)" cmd /k "cd /d "%ROOT%backend\MuyikMusicStudio.Api" && dotnet run --launch-profile http"
start "Muyik frontend (3000)" cmd /k "cd /d "%ROOT%frontend" && npm run dev"

echo Starting services... open http://localhost:3000 once the frontend window shows "Ready".
