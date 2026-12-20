echo "👉 Pull code từ branch develop..."
git pull

echo "👉 Cài dependencies (production)..."
# Cài bằng pnpm (store dùng chung, tiết kiệm dung lượng); package-lock.json vẫn là nguồn chuẩn
pnpm import && pnpm install --frozen-lockfile --config.node-linker=hoisted --allow-build=esbuild --allow-build=canvas --allow-build=sharp --allow-build=bcrypt --allow-build=msgpackr-extract --allow-build=@swc/core --allow-build=@prisma/engines --allow-build=prisma --allow-build=argon2 --config.strict-dep-builds=false

echo "👉 Build project..."
npm run build

echo "👉 Reload PM2..."
pm2 reload mbh

echo "✅ Deploy thành công!"