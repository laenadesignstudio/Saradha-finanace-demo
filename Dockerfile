FROM node:24-bookworm-slim
ENV NODE_ENV=production
# Trust the bundled public Supabase root without disabling TLS verification.
ENV NODE_EXTRA_CA_CERTS=/app/supabase/prod-ca-2021.crt
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-fund --no-audit
COPY --chown=node:node server/ server/
COPY --chown=node:node public/ public/
COPY --chown=node:node scripts/ scripts/
COPY --chown=node:node supabase/ supabase/
USER node
EXPOSE 8080
CMD ["node", "server/index.js"]
