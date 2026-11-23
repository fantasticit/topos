"""验证同名索引替换不会被 Django 的迁移优化器消去。"""

import unittest

from django.db import migrations, models
from django.db.migrations.optimizer import MigrationOptimizer


class IndexReplacementTests(unittest.TestCase):
    def setUp(self):
        self.addition = migrations.AddIndex(
            "Pony", models.Index(fields=["weight"], name="idx_pony")
        )
        self.removal = migrations.RemoveIndex("Pony", "idx_pony")
        self.optimizer = MigrationOptimizer()

    def test_add_then_remove_cancels(self):
        operations = [self.addition, self.removal]
        self.assertEqual(self.optimizer.optimize(operations, "sample"), [])

    def test_remove_then_add_preserves_replacement(self):
        operations = [self.removal, self.addition]
        self.assertEqual(self.optimizer.optimize(operations, "sample"), operations)


if __name__ == "__main__":
    unittest.main()
