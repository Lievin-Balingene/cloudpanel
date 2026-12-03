# Locations communes du panel SPA + API (inclus depuis vzone.conf / vzone-ports.conf)
# Attendu dans le server parent :
#   set $vzone_portal admin|client|shared|webmail;
#   set $vzone_api_host <hostname Django ALLOWED_HOSTS>;  # sur ports dédiés = FQDN panel
#     (sur :80/:443 panel, utiliser $host)
client_max_body_size 2048m;
client_body_timeout 3600s;

root /opt/vzone/frontend/dist;
index index.html;

# Headers sécurité panel (SPA + API)
# HSTS : les UA ignorent l'en-tête reçu en clair HTTP ; utile sur :443/:908x TLS.
add_header X-Frame-Options "SAMEORIGIN" always;
add_header X-Content-Type-Options "nosniff" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
add_header Cross-Origin-Opener-Policy "same-origin-allow-popups" always;
add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'" always;

# Indique au SPA quel portail est actif (admin / client / shared)
location = /portal.json {
    default_type application/json;
    add_header Cache-Control "no-store" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    return 200 '{"portal":"$vzone_portal"}';
}

location /assets/ {
    try_files $uri =404;
    expires 30d;
    gzip_static on;
    add_header Cache-Control "public, immutable" always;
    add_header X-Content-Type-Options "nosniff" always;
    access_log off;
}

location ^~ /api/v1/files/upload/ {
    proxy_pass http://vzone_asgi;
    proxy_http_version 1.1;
    # Host canonique panel (domaine:9082 style cPanel → pas de DisallowedHost)
    proxy_set_header Host $vzone_api_host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Original-Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Port $server_port;
    proxy_set_header X-Vzone-Portal $vzone_portal;
    proxy_set_header Connection "";
    client_max_body_size 2048m;
    client_body_timeout 3600s;
    proxy_request_buffering off;
    proxy_buffering off;
    proxy_connect_timeout 60s;
    proxy_send_timeout 3600s;
    proxy_read_timeout 3600s;
}

location /api/ {
    proxy_pass http://vzone_asgi;
    proxy_http_version 1.1;
    proxy_set_header Host $vzone_api_host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Original-Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Port $server_port;
    proxy_set_header X-Vzone-Portal $vzone_portal;
    proxy_set_header Connection "";
    proxy_connect_timeout 60s;
    proxy_send_timeout 300s;
    proxy_read_timeout 300s;
    proxy_next_upstream error timeout http_502 http_503;
    gzip on;
    gzip_proxied any;
    gzip_types application/json application/javascript text/css text/plain application/xml;
}

location /ws/ {
    proxy_pass http://vzone_asgi;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_set_header Host $vzone_api_host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Original-Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Vzone-Portal $vzone_portal;
    proxy_read_timeout 86400;
}

location /admin/ {
    proxy_pass http://vzone_asgi;
    proxy_set_header Host $vzone_api_host;
    proxy_set_header X-Forwarded-Host $host;
    proxy_set_header X-Original-Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Vzone-Portal $vzone_portal;
}

location /static/ {
    alias /opt/vzone/backend/staticfiles/;
    expires 7d;
    access_log off;
}

include /etc/nginx/snippets/vzone-phpmyadmin.inc;

location / {
    try_files $uri $uri/ /index.html;
    add_header Cache-Control "no-store" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'" always;
}

location = /index.html {
    add_header Cache-Control "no-store" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'" always;
}
