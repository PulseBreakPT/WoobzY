FROM node:24-bookworm-slim AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
WORKDIR /app/backend
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 CAIS_FRONTEND_DIR=/app/frontend/build
COPY backend/requirements-runtime.txt ./
RUN pip install --no-cache-dir -r requirements-runtime.txt
COPY backend/ ./
COPY --from=frontend /app/frontend/build /app/frontend/build
RUN useradd --system --uid 10001 cais
USER cais
EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn hosting:app --host 0.0.0.0 --port ${PORT:-8000}"]
