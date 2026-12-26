FROM node:22-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 python3-pandas poppler-utils tesseract-ocr tesseract-ocr-chi-sim \
    chromium fonts-noto-cjk pandoc postgresql-client ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /petinos
COPY app/package.json app/package-lock.json ./app/
RUN cd app && npm ci --omit=dev
COPY app ./app
# 产品真实版本号在 electron/package.json（桌面包按它打 dmg）。server.mjs 先读
# ../electron/package.json 再回落 app/package.json；不搬这一份进来，容器里只能
# 读到侧车那份 0.1.0，侧栏就会显示一个假版本。
COPY electron/package.json ./electron/package.json
COPY knowledge ./knowledge
COPY sandbox/sql ./sandbox/sql
COPY deploy/entrypoint.sh /usr/local/bin/petinos-entrypoint
RUN chmod +x /usr/local/bin/petinos-entrypoint
ENV NODE_ENV=production PORT=7081 \
    CHROME_BIN=/usr/bin/chromium \
    PDFTOTEXT_BIN=/usr/bin/pdftotext PDFTOPPM_BIN=/usr/bin/pdftoppm \
    TESSERACT_BIN=/usr/bin/tesseract PANDOC_BIN=/usr/bin/pandoc
EXPOSE 7081
ENTRYPOINT ["/usr/local/bin/petinos-entrypoint"]
