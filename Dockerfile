FROM node:20-alpine

WORKDIR /app

# Copy only the backend application files
COPY --chown=node:node dev-api-server.mjs README.md ./
COPY --chown=node:node api ./api

# Switch to the non-root user (node user has UID 1000 in official alpine images)
USER node

# Hugging Face Spaces requires port 7860
EXPOSE 7860
ENV PORT=7860

CMD ["node", "dev-api-server.mjs"]
