"""
Locust load test for CloudMart API Gateway and Microservices.
Usage:
  locust -f scripts/locustfile.py --host=http://127.0.0.1:3000 --users 30 --spawn-rate 5 --run-time 30s --headless
"""
import random
from locust import HttpUser, task, between

SKUS = ["CM-EL-101", "CM-EL-102", "CM-HM-201", "CM-AP-301", "CM-AC-403", "CM-FT-502"]


class CloudMartUser(HttpUser):
    wait_time = between(0.2, 0.8)

    def on_start(self):
        resp = self.client.post("/api/v1/auth/login", json={"role": "customer"})
        self.token = resp.json().get("token", "") if resp.status_code == 200 else ""
        self.headers = {"Authorization": f"Bearer {self.token}"} if self.token else {}

    @task(6)
    def browse_catalogue(self):
        self.client.get("/api/v1/catalogue?limit=20", name="/api/v1/catalogue")

    @task(2)
    def check_order_summary(self):
        self.client.get("/api/v1/orders/summary", name="/api/v1/orders/summary")

    @task(1)
    def check_analytics_funnel(self):
        self.client.get("/api/v1/analytics/funnel", name="/api/v1/analytics/funnel")

    @task(1)
    def place_order(self):
        sku = random.choice(SKUS)
        self.client.post(
            "/api/v1/orders",
            json={"sku": sku, "quantity": 1, "customerId": "locust-cust"},
            headers=self.headers,
            name="/api/v1/orders [POST]",
        )
