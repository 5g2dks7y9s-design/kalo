# Рулетка желаний

Регистрация и вход, ID и баланс у каждого пользователя, колесо с желаниями, несколько рулеток,
админ-панель (пополнение по ID, добавление и удаление рулеток).

## Запуск на своём компьютере
    npm install
    ADMIN_USERNAME=admin npm start      # Windows: set ADMIN_USERNAME=admin && npm start
Откройте http://localhost:3000, зарегистрируйтесь с логином `admin` — этот аккаунт станет админом.

## Публикация в интернете (Render.com, бесплатно)
1. Загрузите папку на GitHub.
2. На render.com: New → Web Service → выберите репозиторий.
   Build command: `npm install`, Start command: `npm start`.
3. Environment: `ADMIN_USERNAME` = ваш логин админа, `NODE_ENV` = `production`.
4. Чтобы база не стиралась при перезапуске, добавьте Disk (платный) и задайте
   `DB_FILE=/data/data.sqlite`, либо используйте любой VPS.
Сразу после запуска зарегистрируйтесь под логином админа, пока его не занял кто-то другой.
