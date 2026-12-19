FROM node:22-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
RUN mkdir -p data auth_info && chmod -R 777 /app
EXPOSE 7860
CMD ["node", "index.js"]
