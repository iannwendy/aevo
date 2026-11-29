const express = require('express');
const router = express.Router();
const prisma = require('../../utils/prisma');
const { authMiddleware, adminOnly } = require('../../middleware/auth');
const { isSafeImageUrl } = require('../../utils/security');
const {
  getCacheValue,
  setCacheValue,
  invalidateStorefrontCache,
} = require('../../utils/redis');

// Get all active categories
router.get('/', async (req, res) => {
  try {
    const cached = await getCacheValue('categories:all');
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      return res.json(cached);
    }

    const categories = await prisma.category.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      include: {
        _count: {
          select: { products: { where: { isActive: true } } },
        },
      },
    });

    const payload = categories.map((c) => ({
      ...c,
      productCount: c._count?.products ?? 0,
    }));

    await setCacheValue('categories:all', payload, 30);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (error) {
    console.error('Get categories error:', error);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

// Get single category (by ID or slug) with products
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const cacheKey = `categories:detail:${String(id).trim().toLowerCase()}`;
    const cached = await getCacheValue(cacheKey);
    if (cached) {
      res.setHeader('X-Cache', 'HIT');
      return res.json(cached);
    }

    const category = await prisma.category.findFirst({
      where: {
        isActive: true,
        OR: [{ id }, { slug: id.toLowerCase() }],
      },
      include: {
        products: {
          where: { isActive: true },
          orderBy: { createdAt: 'desc' },
          include: {
            category: true,
            variants: {
              where: { isActive: true },
              orderBy: { price: 'asc' },
            },
            images: {
              orderBy: { position: 'asc' },
            },
          },
        },
      },
    });

    if (!category) {
      return res.status(404).json({ error: 'Category not found' });
    }

    const payload = {
      ...category,
      products: category.products.map((p) => {
        const primary = p.images?.find((img) => img.isPrimary) || p.images?.[0] || null;
        const lowest = p.variants?.[0] || null;
        return {
          ...p,
          category: category.name,
          categorySlug: category.slug,
          price: lowest?.price ?? p.minPrice ?? 0,
          comparePrice: lowest?.comparePrice ?? null,
          image: primary?.url || null,
        };
      }),
    };

    await setCacheValue(cacheKey, payload, 30);
    res.setHeader('X-Cache', 'MISS');
    res.json(payload);
  } catch (error) {
    console.error('Get category error:', error);
    res.status(500).json({ error: 'Failed to fetch category' });
  }
});

// Admin: Create category
router.post('/', authMiddleware, adminOnly, async (req, res) => {
  try {
    const { name, description, image } = req.body;

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Category name is required' });
    }

    if (image && !isSafeImageUrl(image)) {
      return res.status(400).json({ error: 'Invalid or unsafe image URL' });
    }

    const cleanName = String(name).trim();
    if (cleanName.length > 120 || String(description || '').length > 1000) {
      return res.status(400).json({ error: 'Category name or description exceeds maximum allowed length' });
    }
    const slug = cleanName
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^\w-]/g, '');
    if (!slug) {
      return res.status(400).json({ error: 'Category name must contain alphanumeric characters' });
    }

    const category = await prisma.category.create({
      data: {
        name: cleanName,
        slug,
        description: description || null,
        image: image || null,
      },
    });

    await invalidateStorefrontCache();
    res.status(201).json(category);
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(400).json({ error: 'Category already exists' });
    }
    res.status(500).json({ error: 'Failed to create category' });
  }
});

// Admin: Update category
router.put('/:id', authMiddleware, adminOnly, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, description, image, isActive } = req.body;

    const data = {};
    if (name !== undefined) {
      const cleanName = String(name).trim();
      if (!cleanName) {
        return res.status(400).json({ error: 'Category name cannot be empty' });
      }
      if (cleanName.length > 120) {
        return res.status(400).json({ error: 'Category name exceeds maximum allowed length' });
      }
      const nextSlug = cleanName
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^\w-]/g, '');
      if (!nextSlug) {
        return res.status(400).json({ error: 'Category name must contain alphanumeric characters' });
      }
      data.name = cleanName;
      data.slug = nextSlug;
    }
    if (description !== undefined) {
      if (String(description || '').length > 1000) {
        return res.status(400).json({ error: 'Category description exceeds maximum allowed length' });
      }
      data.description = description;
    }
    if (image !== undefined) {
      if (image && !isSafeImageUrl(image)) {
        return res.status(400).json({ error: 'Invalid or unsafe image URL' });
      }
      data.image = image;
    }
    if (isActive !== undefined) data.isActive = Boolean(isActive);

    const category = await prisma.category.update({
      where: { id },
      data,
    });

    await invalidateStorefrontCache();
    res.json(category);
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ error: 'Category not found' });
    }
    res.status(500).json({ error: 'Failed to update category' });
  }
});

// Admin: Delete category (soft delete)
router.delete('/:id', authMiddleware, adminOnly, async (req, res) => {
  try {
    const { id } = req.params;

    await prisma.category.update({
      where: { id },
      data: { isActive: false },
    });

    await invalidateStorefrontCache();
    res.json({ message: 'Category deleted' });
  } catch (error) {
    if (error.code === 'P2025') {
      return res.status(404).json({ error: 'Category not found' });
    }
    res.status(500).json({ error: 'Failed to delete category' });
  }
});

module.exports = router;
