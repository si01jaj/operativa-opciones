FROM node:22-alpine

WORKDIR /app

COPY package.json server.mjs manual-operativa-opciones.html ./
COPY screener-europa ./screener-europa

RUN mkdir -p /app/screener-europa/data /app/screener-europa/output \
    && chown -R node:node /app

USER node

ENV HOST=0.0.0.0
ENV PORT=3080
ENV CAPITAL=45000
ENV RISK_RATE=0.025
ENV WITH_DAX=false
ENV AUTO_REFRESH_HOUR_CET=19

EXPOSE 3080

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3080) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.mjs"]
