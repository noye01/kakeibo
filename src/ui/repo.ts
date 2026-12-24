import { db } from '../db/db'
import { createRepository } from '../db/repository'

export const repo = createRepository(db)
