FROM node:20-alpine

# Set up a new user with UID 1000 to avoid permission issues in Hugging Face
RUN addgroup -g 1000 user && adduser -u 1000 -G user -s /bin/sh -D user

WORKDIR /app

# Copy package config files
COPY --chown=user:user package*.json ./

# Install production dependencies only
RUN npm ci --only=production

# Copy the rest of the application files
COPY --chown=user:user . .

# Switch to the non-root user
USER user

# Hugging Face Spaces requires port 7860
EXPOSE 7860
ENV PORT=7860

CMD ["node", "dev-api-server.mjs"]
