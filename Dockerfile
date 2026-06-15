FROM node:20-alpine

WORKDIR /app

# Copy package config files
COPY --chown=node:node package*.json ./

# Install production dependencies only
RUN npm ci --only=production

# Copy the rest of the application files
COPY --chown=node:node . .

# Switch to the non-root user (node user has UID 1000 in official alpine images)
USER node

# Hugging Face Spaces requires port 7860
EXPOSE 7860
ENV PORT=7860

CMD ["node", "dev-api-server.mjs"]
