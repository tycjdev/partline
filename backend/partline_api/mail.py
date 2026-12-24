"""Optional email through SMTP. Off unless the owner turns it on in Settings."""

import logging
import smtplib
import ssl
from email.message import EmailMessage

from partline_api.models import StoreSettings
from partline_api.security import unseal

log = logging.getLogger("partline.mail")


def send(settings: StoreSettings, to: str, subject: str, body: str) -> bool:
    if not settings.smtp_enabled or not settings.smtp_host or not to:
        return False
    msg = EmailMessage()
    msg["From"] = settings.smtp_from or settings.smtp_user
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    try:
        if settings.smtp_port == 465:
            with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, context=ssl.create_default_context(), timeout=15) as s:
                if settings.smtp_user:
                    s.login(settings.smtp_user, unseal(settings.smtp_password))
                s.send_message(msg)
        else:
            with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as s:
                s.starttls(context=ssl.create_default_context())
                if settings.smtp_user:
                    s.login(settings.smtp_user, unseal(settings.smtp_password))
                s.send_message(msg)
        return True
    except Exception:  # email must never break a quote request
        log.exception("Sending email to %s failed", to)
        return False
