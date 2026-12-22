import { z } from 'zod'

export const initSchemaInputSchema = {
  template: z.enum(['minimal', 'full', 'ecommerce', 'blog', 'tasks']).describe('Template type to generate')
}

export const initSchemaToolDefinition = {
  name: 'init_schema',
  description: 'Generate a starter schema template. Choose from minimal, full, ecommerce, blog, or tasks templates.'
}

const TEMPLATES: Record<string, { description: string, schema: Record<string, any> }> = {
  minimal: {
    description: 'Minimal schema with just name and description',
    schema: {
      name: {
        type: 'string',
        meta: { required: true, maxLength: 255 }
      },
      description: {
        type: 'text'
      }
    }
  },
  full: {
    description: 'Full schema demonstrating all field types',
    schema: {
      name: {
        type: 'string',
        meta: { required: true, maxLength: 255, label: 'Name', sortable: true }
      },
      description: {
        type: 'text',
        meta: { label: 'Description' }
      },
      count: {
        type: 'number',
        meta: { default: 0, min: 0 }
      },
      price: {
        type: 'decimal',
        meta: { precision: 10, scale: 2 }
      },
      active: {
        type: 'boolean',
        meta: { default: true }
      },
      publishedAt: {
        type: 'date'
      },
      metadata: {
        type: 'json',
        meta: { default: {} }
      },
      tags: {
        type: 'array'
      }
    }
  },
  ecommerce: {
    description: 'E-commerce product schema',
    schema: {
      name: {
        type: 'string',
        meta: { required: true, maxLength: 255, label: 'Product Name', sortable: true }
      },
      sku: {
        type: 'string',
        meta: { unique: true, label: 'SKU' }
      },
      description: {
        type: 'text',
        meta: { label: 'Description' }
      },
      price: {
        type: 'decimal',
        meta: { required: true, precision: 10, scale: 2, min: 0, sortable: true }
      },
      compareAtPrice: {
        type: 'decimal',
        meta: { precision: 10, scale: 2, min: 0 }
      },
      inStock: {
        type: 'boolean',
        meta: { default: true }
      },
      quantity: {
        type: 'number',
        meta: { default: 0, min: 0 }
      },
      categoryId: {
        type: 'string',
        refTarget: 'categories',
        meta: { label: 'Category' }
      },
      images: {
        type: 'json',
        meta: { default: [] }
      },
      tags: {
        type: 'array'
      }
    }
  },
  blog: {
    description: 'Blog post schema',
    schema: {
      title: {
        type: 'string',
        meta: { required: true, maxLength: 255, label: 'Title', sortable: true }
      },
      slug: {
        type: 'string',
        meta: { required: true, unique: true, label: 'URL Slug' }
      },
      content: {
        type: 'text',
        meta: { required: true, label: 'Content' }
      },
      excerpt: {
        type: 'text',
        meta: { maxLength: 500, label: 'Excerpt' }
      },
      published: {
        type: 'boolean',
        meta: { default: false }
      },
      publishedAt: {
        type: 'date',
        meta: { sortable: true }
      },
      authorId: {
        type: 'string',
        refTarget: 'users',
        refScope: 'external',
        meta: { label: 'Author' }
      },
      categoryId: {
        type: 'string',
        refTarget: 'categories',
        meta: { label: 'Category' }
      },
      featuredImage: {
        type: 'string',
        meta: { label: 'Featured Image' }
      },
      tags: {
        type: 'array'
      }
    }
  },
  tasks: {
    description: 'Task management schema',
    schema: {
      title: {
        type: 'string',
        meta: { required: true, maxLength: 255, label: 'Task Title', sortable: true }
      },
      description: {
        type: 'text',
        meta: { label: 'Description' }
      },
      status: {
        type: 'string',
        meta: { required: true, default: 'pending', label: 'Status' }
      },
      priority: {
        type: 'string',
        meta: { default: 'medium', label: 'Priority' }
      },
      dueDate: {
        type: 'date',
        meta: { label: 'Due Date', sortable: true }
      },
      assigneeId: {
        type: 'string',
        refTarget: 'users',
        refScope: 'external',
        meta: { label: 'Assignee' }
      },
      tags: {
        type: 'array'
      },
      checklist: {
        type: 'repeater',
        meta: {
          properties: {
            item: { type: 'string', required: true },
            completed: { type: 'boolean' }
          }
        }
      }
    }
  }
}

export function handleInitSchema(args: { template: string }): {
  template: string
  description: string
  schema: Record<string, any>
  schemaJson: string
  usage: string
} {
  const templateData = TEMPLATES[args.template]

  if (!templateData) {
    return {
      template: args.template,
      description: 'Unknown template',
      schema: {},
      schemaJson: '{}',
      usage: `Unknown template. Available: ${Object.keys(TEMPLATES).join(', ')}`
    }
  }

  const schemaJson = JSON.stringify(templateData.schema, null, 2)

  return {
    template: args.template,
    description: templateData.description,
    schema: templateData.schema,
    schemaJson,
    usage: `Save the schema to a file and run:\ncrouton generate <layer> <collection> --fields-file=<schema-file.json>`
  }
}
