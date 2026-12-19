FROM python:3.12-slim
WORKDIR /validation
RUN pip install --no-cache-dir fastapi httpx sqlalchemy 'psycopg[binary]' pydantic-settings redis websockets pandas yfinance pypdf openpyxl pytest pytest-asyncio psutil
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PYTHONPATH=/workspace/apps/api:/workspace/apps/api/tests:/workspace
WORKDIR /workspace
