# -*- coding: utf-8 -*-
"""读取用户显式配置的职位搜索服务地址，不探测宿主进程。"""
import os
from urllib.parse import urlparse


def get_service_proxy_url():
    url = os.environ.get("TOPOS_JOB_SEARCH_URL", "").strip().rstrip("/")
    if not url:
        return None
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("TOPOS_JOB_SEARCH_URL 必须是完整的 HTTP(S) 服务地址")
    return url
