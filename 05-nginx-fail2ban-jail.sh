#!/usr/bin/env bash
# Run on the VPS after 02-deploy-app.sh (nginx must already be configured and running).
# Adds a fail2ban jail that watches nginx's access log for repeated failed/rate-limited
# admin-login attempts and bans that IP at the firewall level for a period.
set -e

echo "=== Making nginx log enough detail to watch ==="
# Ensure nginx logs status codes in the default combined format (it does by default, but confirm)
nginx -T 2>/dev/null | grep -q "access_log" || echo "WARNING: could not confirm access_log is active — check /etc/nginx/nginx.conf"

echo "=== Creating fail2ban filter for repeated admin auth failures ==="
cat > /etc/fail2ban/filter.d/fsds-admin.conf << 'FILTER_EOF'
[Definition]
# Matches nginx access-log lines hitting admin/auth routes that got 401 or 429
failregex = ^<HOST> .* "(GET|POST|PUT|PATCH|DELETE) /(api/admin|auth/google)[^"]*" (401|429) 
ignoreregex =
FILTER_EOF

echo "=== Creating fail2ban jail using that filter ==="
cat > /etc/fail2ban/jail.d/fsds-admin.conf << 'JAILCONF_EOF'
[fsds-admin]
enabled = true
port = http,https
filter = fsds-admin
logpath = /var/log/nginx/access.log
maxretry = 10
findtime = 600
bantime = 3600
JAILCONF_EOF

systemctl restart fail2ban
sleep 1
fail2ban-client status fsds-admin

echo ""
echo "=== Done. ==="
echo "Any IP hitting 10+ failed/rate-limited admin requests within 10 minutes is now banned"
echo "at the firewall level for 1 hour (not just rate-limited inside the app)."
echo "Check banned IPs anytime with: fail2ban-client status fsds-admin"
